"""
Browser test: real Chrome + extension against the fake Nextcloud.
python3 tests/e2e.py  (from the project root)
"""
import asyncio, inspect, json, os, shutil, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
DATA = "/tmp/tls-e2e/data"
EXT = "/tmp/tls-e2e/ext"
SHOTS = "/tmp/tls-e2e/shots"
ICONS = "/tmp/tls-e2e/icons"
OTHERS = ("b-laptop.json", "c-work.json", "d-old.json", "e-bm.json", "f-v121.json")
results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(("  ✓ " if ok else "  ✗ ") + name + (f" – {detail}" if detail and not ok else ""))


def prepare():
    shutil.rmtree("/tmp/tls-e2e", ignore_errors=True)
    os.makedirs(SHOTS)
    shutil.copytree(f"{ROOT}/fys-tablistsync", EXT)
    m = json.load(open(f"{EXT}/manifest.json"))
    m["host_permissions"] = ["http://127.0.0.1/*"]  # pre-granted: headless Chrome cannot click permission prompts
    json.dump(m, open(f"{EXT}/manifest.json", "w"), indent=2)
    os.makedirs(DATA)
    os.makedirs(ICONS)
    for color, rgb in (("blue", b"\x1f\x5f\xbf\xff"), ("green", b"\x2e\xa0\x43\xff")):
        open(f"{ICONS}/icon-{color}.png", "wb").write(png(rgb))


def png(rgba):
    import struct, zlib
    w = h = 32
    rows = b"".join(b"\x00" + rgba * w for _ in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


async def wait_for(fn, timeout=30, step=0.5):
    end = time.time() + timeout
    while time.time() < end:
        r = fn()
        if inspect.isawaitable(r):
            r = await r
        if r:
            return r
        await asyncio.sleep(step)
    return None


def own_files():
    d = f"{DATA}/tab-list-sync"
    return [f for f in os.listdir(d) if f.endswith(".json") and f not in OTHERS] if os.path.isdir(d) else []


async def main():
    prepare()
    server = subprocess.Popen([sys.executable, f"{ROOT}/tests/fake_nextcloud.py", str(PORT), DATA])
    time.sleep(1)
    try:
        async with async_playwright() as p:
            ctx = await p.chromium.launch_persistent_context(
                "/tmp/tls-e2e/profile", executable_path=os.environ.get("FYS_CHROME", "/usr/bin/google-chrome"), headless=False,
                args=["--headless=new", f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--lang=de-AT"],
                locale="de-AT", env={**os.environ, "LANGUAGE": "de", "LANG": "de_AT.UTF-8"}, viewport={"width": 1100, "height": 900})
            sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            logs = []
            sw.on("console", lambda m: logs.append(f"SW {m.type}: {m.text}"))

            # Some real tabs in the main window.
            main = ctx.pages[0]
            await main.goto(f"{BASE}/page/Alpha")
            for name in ("Beta", "Gamma"):
                pg = await ctx.new_page()
                await pg.goto(f"{BASE}/page/{name}")

            # A second window (Vivaldi without workspace data → one tile per window).
            await sw.evaluate(f"chrome.windows.create({{url: '{BASE}/page/Delta', focused: false}})")
            await asyncio.sleep(1)

            # Own bookmarks (one visited page → icon from the browser cache, one bookmarklet → left out).
            await sw.evaluate(f"""(async () => {{
                const bar = (await chrome.bookmarks.getTree())[0].children[0];
                const f = await chrome.bookmarks.create({{ parentId: bar.id, title: 'E2E-Ordner' }});
                await chrome.bookmarks.create({{ parentId: f.id, title: 'Alpha-Lesezeichen', url: '{BASE}/page/Alpha' }});
                await chrome.bookmarks.create({{ parentId: bar.id, title: 'Bookmarklet', url: 'javascript:void(0)' }});
            }})()""")

            # ---- Options: connect via Login Flow v2 ----
            opt = await ctx.new_page()
            opt.on("console", lambda m: logs.append(f"OPT {m.type}: {m.text}"))
            opt.on("pageerror", lambda e: logs.append(f"OPT pageerror: {e}"))
            await opt.goto(f"chrome-extension://{ext_id}/src/ui/options.html")
            await opt.screenshot(path=f"{SHOTS}/01-options-start.png", full_page=True)
            await opt.fill("#fys-tablistsync-nc-form input[name=url]", f"{BASE}/index.php/apps/files/")
            async with ctx.expect_page() as login_info:
                await opt.click("#fys-tablistsync-nc-form button[type=submit]")
            login = await login_info.value
            await login.wait_for_load_state()
            check("Login-Seite der Nextcloud öffnet sich", "/login/v2/flow/" in login.url, login.url)
            await opt.bring_to_front()
            await opt.screenshot(path=f"{SHOTS}/02-options-waiting.png")
            await login.click("#grant")
            ok = await wait_for(lambda: opt.is_visible("#fys-tablistsync-connected"), 20)
            check("Freigabe → verbunden, App-Passwort übernommen", bool(ok))
            check("Anmelde-Tab wird danach geschlossen", await wait_for(lambda: login.is_closed(), 10) is not None)

            # ---- Upload of own list ----
            await opt.fill("#fys-tablistsync-settings-form input[name=deviceName]", "Test-PC")
            await opt.click("#fys-tablistsync-settings-form button[type=submit]")
            await asyncio.sleep(1)
            files = await wait_for(own_files, 20)
            check("Eigene Gerätedatei wird hochgeladen", bool(files))
            own = None
            if files:
                await asyncio.sleep(2)
                own = json.load(open(f"{DATA}/tab-list-sync/{files[0]}"))
                urls = [t["url"] for ws in own["arbeitsbereiche"] for t in ws["tabs"]]
                check("Datei: Reihenfolge geraet → format → …", list(own.keys())[:4] == ["geraet", "format", "aktualisiert", "verschluesselt"], list(own.keys()))
                check("Datei: Gerätename vor ID", list(own["geraet"].keys())[:2] == ["name", "id"])
                check("Datei: Gerätename übernommen", own["geraet"]["name"] == "Test-PC", own["geraet"])
                check("Datei: url steht im Tab an erster Stelle", list(own["arbeitsbereiche"][0]["tabs"][0].keys())[0] == "url")
                check("Datei: Tabs des Fensters enthalten, Erweiterungsseiten nicht", any("/page/Alpha" in u for u in urls) and not any("chrome-extension" in u for u in urls), urls)
                groups = own["arbeitsbereiche"]
                check("Datei: eine Gruppe pro Fenster (ohne Arbeitsbereichsdaten)", len(groups) == 2 and [g["fenster"] for g in groups] == [1, 2] and any("/page/Delta" in t["url"] for t in groups[1]["tabs"]), [(g["fenster"], [t["url"] for t in g["tabs"]]) for g in groups])
                check("Datei: zuletzt aktives Fenster zuerst", any("/page/Alpha" in t["url"] for t in groups[0]["tabs"]))
                check("Datei: Favicons als Referenz + eigenes Objekt am Ende", list(own.keys())[-1] == "icons" and len(own["icons"]) >= 1, own.get("icons", {}).keys())
                check("Datei 2.0: Format bleibt fys-tablistsync/1, inhalt = Tabs + Lesezeichen", own["format"] == "fys-tablistsync/1" and own.get("inhalt") == ["tabs", "lesezeichen"], own.get("inhalt"))
                check("Datei 2.0: Reihenfolge … inhalt → arbeitsbereiche → lesezeichen → icons", list(own.keys()) == ["geraet", "format", "aktualisiert", "verschluesselt", "inhalt", "arbeitsbereiche", "lesezeichen", "icons"], list(own.keys()))
                flat = json.dumps(own.get("lesezeichen", []))
                e2e_folder = [f for top in own.get("lesezeichen", []) for f in top["eintraege"] if f.get("ordner") == "E2E-Ordner"]
                check("Datei 2.0: eigener Lesezeichen-Ordner mit Lesezeichen", bool(e2e_folder) and e2e_folder[0]["eintraege"][0]["url"].endswith("/page/Alpha"), flat[:300])
                check("Datei 2.0: Lesezeichen: url an erster Stelle, Icon aus Browser-Cache", bool(e2e_folder) and list(e2e_folder[0]["eintraege"][0].keys()) == ["url", "titel", "icon", "id"] and e2e_folder[0]["eintraege"][0]["icon"] in own["icons"], e2e_folder[:1])
                check("Datei 2.0: Bookmarklet ausgelassen", "javascript:" not in flat)

            # ---- Other devices appear in the popup ----
            subprocess.run(["node", f"{ROOT}/tests/gen_devices.mjs", DATA, ICONS, BASE], check=True, capture_output=True)
            pop = await ctx.new_page()
            await pop.set_viewport_size({"width": 420, "height": 600})
            pop.on("pageerror", lambda e: logs.append(f"POPUP pageerror: {e}"))
            pop.on("console", lambda m: logs.append(f"POPUP {m.type}: {m.text}"))
            await pop.goto(f"chrome-extension://{ext_id}/src/ui/popup.html")
            got = await wait_for(lambda: pop.locator(".fys-tablistsync-device").count(), 20)
            names = await pop.locator(".fys-tablistsync-device").all_inner_texts()
            check("Popup: ein Reiter pro anderem Gerät (eigenes fehlt)", sorted(names) == ["Alter Rechner", "Arbeits-PC", "Laptop", "Lesezeichen-PC", "Wohnzimmer"], names)
            await pop.click(".fys-tablistsync-device:has-text('Laptop')")
            await asyncio.sleep(0.3)
            tiles = await pop.locator(".fys-tablistsync-tile").all_inner_texts()
            check("Popup: Arbeitsbereiche als Kacheln", len(tiles) == 3, tiles)
            check("Popup: benannte Kachel zeigt Namen", tiles and tiles[0].startswith("Verein"), tiles)
            check("Popup: unbenannte Kachel zeigt erste Tab-Titel kommagetrennt", len(tiles) > 1 and "Login Flow" in tiles[1] and "," in tiles[1], tiles)
            check("Popup: erster Arbeitsbereich ist aufgeklappt", await pop.locator(".fys-tablistsync-entries").count() == 1 and await pop.locator(".fys-tablistsync-tile").first.get_attribute("aria-expanded") == "true")
            await pop.screenshot(path=f"{SHOTS}/03-popup-laptop.png", full_page=True)
            await pop.locator(".fys-tablistsync-tile").nth(1).click()
            await asyncio.sleep(0.2)
            exp = [await pop.locator(".fys-tablistsync-tile").nth(i).get_attribute("aria-expanded") for i in range(3)]
            check("Popup: Aufklappen schließt die anderen Kacheln", exp == ["false", "true", "false"], exp)
            await pop.screenshot(path=f"{SHOTS}/04-popup-second-tile.png", full_page=True)

            # Neutral highlight (no red) + icons in full entry height
            border = await pop.locator(".fys-tablistsync-tile.is-open").evaluate("e => getComputedStyle(e).borderTopColor")
            check("Offene Kachel ohne rote Umrandung", border not in ("rgb(192, 57, 43)", "rgb(179, 38, 30)"), border)
            sizes = await pop.locator(".fys-tablistsync-entry").first.evaluate("e => [e.querySelector('.fys-tablistsync-favicon').getBoundingClientRect().height, e.querySelector('.fys-tablistsync-entry-text').getBoundingClientRect().height]")
            check("Icon in voller Höhe des Eintrags", abs(sizes[0] - sizes[1]) <= 1, sizes)
            check("Standard-Darstellung: wie Browser", await pop.evaluate("document.documentElement.dataset.fysTheme") == "auto")

            # Dark and light style via settings
            for theme in ("dark", "light"):
                await opt.select_option("#fys-tablistsync-settings-form select[name=appearance]", theme)
                await opt.click("#fys-tablistsync-settings-form button[type=submit]")
                await asyncio.sleep(0.5)
                await pop.reload()
                await wait_for(lambda: pop.locator(".fys-tablistsync-device").count(), 10)
                await pop.click(".fys-tablistsync-device:has-text('Laptop')")
                await asyncio.sleep(0.3)
                check(f"Darstellung „{theme}“ wird übernommen", await pop.evaluate("document.documentElement.dataset.fysTheme") == theme)
                await pop.screenshot(path=f"{SHOTS}/03b-popup-{theme}.png", full_page=True)
            await opt.select_option("#fys-tablistsync-settings-form select[name=appearance]", "auto")
            await opt.click("#fys-tablistsync-settings-form button[type=submit]")
            await pop.reload()
            await wait_for(lambda: pop.locator(".fys-tablistsync-device").count(), 10)
            await pop.click(".fys-tablistsync-device:has-text('Laptop')")
            await asyncio.sleep(0.3)
            await pop.locator(".fys-tablistsync-tile").nth(1).click()
            await asyncio.sleep(0.2)

            # Entries: favicon, title above url
            entry = pop.locator(".fys-tablistsync-entry").first
            check("Eintrag: Titel und URL vorhanden", "Login Flow" in await entry.inner_text() and "docs.nextcloud.com" in await entry.inner_text())

            # Click with Ctrl → background tab; popup stays
            n_before = len(ctx.pages)
            await entry.click(modifiers=["Control"])
            await asyncio.sleep(1)
            new = [pg for pg in ctx.pages if "docs.nextcloud.com" in pg.url or "LoginFlow" in pg.url]
            check("Strg-Klick öffnet Tab im Hintergrund, Liste bleibt offen", len(ctx.pages) == n_before + 1 and not pop.is_closed(), [pg.url for pg in ctx.pages])

            # Encrypted device without passphrase
            await pop.click(".fys-tablistsync-device:has-text('Arbeits-PC')")
            await asyncio.sleep(0.3)
            check("Verschlüsseltes Gerät ohne Passphrase: Hinweis statt Liste", await pop.locator("#fys-tablistsync-panel .fys-tablistsync-hint").count() == 1 and await pop.locator(".fys-tablistsync-tile").count() == 0)
            await pop.screenshot(path=f"{SHOTS}/05-popup-locked.png", full_page=True)

            # Inactive device
            await pop.click(".fys-tablistsync-device:has-text('Alter Rechner')")
            await asyncio.sleep(0.3)
            cls = await pop.locator(".fys-tablistsync-device:has-text('Alter Rechner')").get_attribute("class")
            check("Inaktives Gerät grau + „Entfernen“", "is-inactive" in cls and await pop.locator(".fys-tablistsync-foot .fys-tablistsync-linkbtn").count() == 1, cls)
            await pop.screenshot(path=f"{SHOTS}/06-popup-inactive.png", full_page=True)
            pop.once("dialog", lambda d: asyncio.ensure_future(d.accept()))
            await pop.click(".fys-tablistsync-foot .fys-tablistsync-linkbtn")
            gone = await wait_for(lambda: not os.path.exists(f"{DATA}/tab-list-sync/d-old.json"), 10)
            check("Entfernen löscht die Datei am Server", bool(gone))

            # ---- Passphrase → encrypted device readable; own upload encrypted ----
            await opt.bring_to_front()
            await opt.fill("#fys-tablistsync-settings-form input[name=passphrase]", "gemeinsame passphrase")
            await opt.check("#fys-tablistsync-settings-form input[name=encrypt]")
            await opt.click("#fys-tablistsync-settings-form button[type=submit]")

            async def own_encrypted():
                f = own_files()
                return f and json.load(open(f"{DATA}/tab-list-sync/{f[0]}")).get("verschluesselt") is True
            check("Eigene Datei wird nach Einschalten verschlüsselt", bool(await wait_for(own_encrypted, 30)))
            if own_files():
                enc = json.load(open(f"{DATA}/tab-list-sync/{own_files()[0]}"))
                check("Verschlüsselt: Gerätename lesbar, Tabs nicht", enc["geraet"]["name"] == "Test-PC" and "page/Alpha" not in json.dumps(enc))

            await pop.bring_to_front()
            await pop.reload()
            await wait_for(lambda: pop.locator(".fys-tablistsync-device").count(), 10)
            await pop.click(".fys-tablistsync-device:has-text('Arbeits-PC')")
            ok = await wait_for(lambda: pop.locator(".fys-tablistsync-entry:has-text('Vertrauliche Seite')").count(), 30)
            check("Mit Passphrase: verschlüsseltes Gerät lesbar", bool(ok))
            await pop.screenshot(path=f"{SHOTS}/07-popup-decrypted.png", full_page=True)

            # Foreground click opens tab in current window
            n_before = len(ctx.pages)
            await pop.locator(".fys-tablistsync-entry:has-text('Penpot')").click()
            # No internet in the test environment → check the tab's target URL via the extension API.
            opened = await wait_for(lambda: sw.evaluate("chrome.tabs.query({}).then(ts => ts.some(t => (t.pendingUrl || t.url || '').includes('penpot.app')))"), 10)
            check("Klick öffnet den Eintrag als neuen Tab", bool(opened))


            # ---- 2.0: bookmarks in the popup ----
            # The foreground click above closed the popup → open it again.
            pop = await ctx.new_page()
            await pop.set_viewport_size({"width": 420, "height": 600})
            pop.on("pageerror", lambda e: logs.append(f"POPUP pageerror: {e}"))
            pop.on("console", lambda m: logs.append(f"POPUP {m.type}: {m.text}"))
            await pop.goto(f"chrome-extension://{ext_id}/src/ui/popup.html")
            await wait_for(lambda: pop.locator(".fys-tablistsync-device").count(), 20)
            await pop.click(".fys-tablistsync-device:has-text('Laptop')")
            await asyncio.sleep(0.3)
            views = await pop.locator(".fys-tablistsync-view").all_inner_texts()
            check("Popup 2.0: Reiterzeile Tabs | Lesezeichen unter den Geräten", len(views) == 2 and views[0].startswith("Tabs") and views[1].startswith("Lesezeichen"), views)
            check("Popup 2.0: Anzahl im Reiter (Lesezeichen)", views[1].replace("\n", " ").strip().endswith("5"), views)
            await pop.click(".fys-tablistsync-view[data-fys-view=bookmarks]")
            await asyncio.sleep(0.4)
            tiles = await pop.locator(".fys-tablistsync-tile").all_inner_texts()
            check("Popup 2.0: oberste Ordner als Kacheln, leere ausgeblendet", len(tiles) == 2 and tiles[0].startswith("Lesezeichenleiste") and tiles[1].startswith("Weitere Lesezeichen"), tiles)
            check("Popup 2.0: erste Kachel offen", await pop.locator(".fys-tablistsync-tile").first.get_attribute("aria-expanded") == "true")
            folders = await pop.locator(".fys-tablistsync-folder").all_inner_texts()
            check("Popup 2.0: Unterordner zugeklappt, leerer Ordner ausgeblendet", len(folders) == 1 and "Kunden" in folders[0] and await pop.locator(".fys-tablistsync-entries.is-nested").count() == 0, folders)
            labels = await pop.locator(".fys-tablistsync-tile.is-open + ul > li").evaluate_all("els => els.map(e => e.querySelector('.fys-tablistsync-folder') ? 'F' : 'L')")
            check("Popup 2.0: Unterordner vor den Lesezeichen", labels == ["F", "L", "L"], labels)
            await pop.click(".fys-tablistsync-folder:has-text('Kunden')")
            await asyncio.sleep(0.3)
            await pop.click(".fys-tablistsync-folder:has-text('Archiv')")
            await asyncio.sleep(0.3)
            check("Popup 2.0: Ordnerbaum lässt sich aufklappen (mehrere Ebenen)", await pop.locator(".fys-tablistsync-entry:has-text('Alter Kunde')").count() == 1 and await pop.locator(".fys-tablistsync-folder.is-open").count() == 2)
            local = await wait_for(lambda: pop.locator(".fys-tablistsync-entry:has-text('Testseite Beta') img.fys-tablistsync-favicon--local").count(), 10)
            check("Popup 2.0: fehlendes Icon aus eigenem Cache, monochrom", bool(local))
            if local:
                style = await pop.locator(".fys-tablistsync-favicon--local").first.evaluate("e => [getComputedStyle(e).filter, getComputedStyle(e).opacity]")
                check("Popup 2.0: Ersatz-Icon grau und blass", "grayscale(1)" in style[0] and float(style[1]) < 0.6, style)
            check("Popup 2.0: ohne Icon im Cache bleibt der Platz leer", await pop.locator(".fys-tablistsync-entry:has-text('Alter Kunde') .fys-tablistsync-favicon--none").count() == 1)
            sel_bg = await pop.locator(".fys-tablistsync-view.is-selected").evaluate("e => getComputedStyle(e).backgroundColor")
            check("Popup 2.0: gewählter Reiter ohne Rot", sel_bg not in ("rgb(192, 57, 43)", "rgb(179, 38, 30)"), sel_bg)
            await pop.screenshot(path=f"{SHOTS}/09-popup-bookmarks.png", full_page=True)
            n_before = len(ctx.pages)
            await pop.locator(".fys-tablistsync-entry:has-text('Kunde Eins')").click(modifiers=["Control"])
            opened = await wait_for(lambda: sw.evaluate("chrome.tabs.query({}).then(ts => ts.some(t => (t.pendingUrl || t.url || '').includes('kunde-eins.at')))"), 10)
            check("Popup 2.0: Strg-Klick öffnet Lesezeichen im Hintergrund, Liste bleibt offen", bool(opened) and not pop.is_closed())

            await pop.reload()
            await wait_for(lambda: pop.locator(".fys-tablistsync-view").count(), 10)
            check("Popup 2.0: gewählte Ansicht wird gemerkt", await pop.locator(".fys-tablistsync-view.is-selected").get_attribute("data-fys-view") == "bookmarks")
            await pop.click(".fys-tablistsync-device:has-text('Wohnzimmer')")
            await asyncio.sleep(0.3)
            hint = await pop.locator("#fys-tablistsync-panel .fys-tablistsync-hint").all_inner_texts()
            check("Popup 2.0: Gerät mit 1.2.1 → Tabs-Ansicht, Lesezeichen als nicht übertragen markiert",
                  await pop.locator(".fys-tablistsync-view.is-selected").get_attribute("data-fys-view") == "tabs" and "is-unavailable" in (await pop.locator(".fys-tablistsync-view[data-fys-view=bookmarks]").get_attribute("class")) and await pop.locator(".fys-tablistsync-tile").count() == 1, hint)
            await pop.click(".fys-tablistsync-view[data-fys-view=bookmarks]")
            await asyncio.sleep(0.3)
            hint = " ".join(await pop.locator("#fys-tablistsync-panel .fys-tablistsync-hint").all_inner_texts())
            check("Popup 2.0: Hinweis „überträgt keine Lesezeichen“", "keine Lesezeichen" in hint, hint)
            await pop.screenshot(path=f"{SHOTS}/10-popup-no-bookmarks.png", full_page=True)
            await pop.click(".fys-tablistsync-view[data-fys-view=tabs]")
            await asyncio.sleep(0.3)
            await pop.click(".fys-tablistsync-device:has-text('Lesezeichen-PC')")
            await asyncio.sleep(0.3)
            check("Popup 2.0: Gerät nur mit Lesezeichen zeigt direkt die Lesezeichen", await pop.locator(".fys-tablistsync-entry:has-text('Nur Lesezeichen')").count() == 1)
            await pop.click(".fys-tablistsync-view[data-fys-view=tabs]")
            await asyncio.sleep(0.3)
            hint = " ".join(await pop.locator("#fys-tablistsync-panel .fys-tablistsync-hint").all_inner_texts())
            check("Popup 2.0: Hinweis „überträgt keine Tabs“", "keine Tabs" in hint, hint)
            await pop.click(".fys-tablistsync-device:has-text('Arbeits-PC')")
            await asyncio.sleep(0.3)
            await pop.click(".fys-tablistsync-view[data-fys-view=bookmarks]")
            await asyncio.sleep(0.3)
            check("Popup 2.0: verschlüsselte Lesezeichen mit Passphrase lesbar", await pop.locator(".fys-tablistsync-entry:has-text('Geheimes Lesezeichen')").count() == 1)

            # ---- 2.0: "sync now" button next to the gear ----
            with open(f"{DATA}/tab-list-sync/e-bm.json") as fh:
                doc = json.load(fh)
            doc["lesezeichen"][0]["eintraege"].append({"url": "https://sofort.example/", "titel": "Sofort da", "icon": None, "id": "77"})
            with open(f"{DATA}/tab-list-sync/e-bm.json", "w") as fh:
                json.dump(doc, fh)
            await pop.click(".fys-tablistsync-device:has-text('Lesezeichen-PC')")
            await asyncio.sleep(0.3)
            check("Popup 2.0: Button „Jetzt synchronisieren“ neben dem Zahnrad", await pop.locator(".fys-tablistsync-head-actions #fys-tablistsync-sync + #fys-tablistsync-settings").count() == 1 and await pop.get_attribute("#fys-tablistsync-sync", "title") == "Jetzt synchronisieren")
            await pop.screenshot(path=f"{SHOTS}/12-popup-sync-button.png")
            await pop.click("#fys-tablistsync-sync")
            ok = await wait_for(lambda: pop.locator(".fys-tablistsync-entry:has-text('Sofort da')").count(), 15)
            check("Jetzt synchronisieren: neue Liste erscheint ohne Neuladen", bool(ok))
            check("Jetzt synchronisieren: Button wieder bereit", bool(await wait_for(lambda: pop.evaluate("!document.getElementById('fys-tablistsync-sync').classList.contains('is-busy')"), 15)))

            # ---- 2.0: small browser window limits the popup → only the list scrolls ----
            await pop.click(".fys-tablistsync-device:has-text('Laptop')")
            await pop.click(".fys-tablistsync-view[data-fys-view=tabs]")
            await asyncio.sleep(0.3)
            await pop.set_viewport_size({"width": 420, "height": 260})
            await asyncio.sleep(0.5)
            fit = await pop.evaluate("""() => { const p = document.getElementById('fys-tablistsync-panel'); return [document.documentElement.scrollHeight, innerHeight, p.scrollHeight > p.clientHeight, getComputedStyle(document.body).overflowY]; }""")
            check("Kleines Fenster: Popup scrollt nicht, nur die Liste", fit[0] <= fit[1] and fit[2], fit)
            await pop.screenshot(path=f"{SHOTS}/13-popup-small.png")
            await pop.set_viewport_size({"width": 420, "height": 600})
            await asyncio.sleep(0.5)
            fit = await pop.evaluate("""() => { const p = document.getElementById('fys-tablistsync-panel'); return [document.documentElement.scrollHeight, innerHeight, p.style.maxHeight]; }""")
            check("Wieder groß: Liste nutzt die volle Höhe", fit[0] <= fit[1] and fit[2] == "", fit)

            # ---- 2.0: bookmark change → upload; checkboxes ----
            def own_doc():
                f = own_files()
                return json.load(open(f"{DATA}/tab-list-sync/{f[0]}")) if f else None
            before = (own_doc() or {}).get("aktualisiert")
            await sw.evaluate("chrome.bookmarks.getTree().then(t => chrome.bookmarks.create({ parentId: t[0].children[0].id, title: 'Neu', url: 'https://neu.example/' }))")
            changed = await wait_for(lambda: (own_doc() or {}).get("aktualisiert") not in (None, before), 75, 1)
            check("Neues Lesezeichen → Upload nach etwa 30 s", bool(changed))

            await opt.bring_to_front()
            await opt.reload()
            check("Einstellungen 2.0: beide Checkboxen standardmäßig an", await opt.is_checked("input[name=syncTabs]") and await opt.is_checked("input[name=syncBookmarks]"))
            await opt.uncheck("input[name=syncBookmarks]")
            await opt.click("#fys-tablistsync-settings-form button[type=submit]")
            ok = await wait_for(lambda: (own_doc() or {}).get("inhalt") == ["tabs"], 30)
            check("Lesezeichen aus: Datei enthält nur noch Tabs", bool(ok), (own_doc() or {}).get("inhalt"))
            check("Hinweis „beides aus“ noch verborgen", not await opt.is_visible("#fys-tablistsync-transfer-off"))
            await opt.uncheck("input[name=syncTabs]")
            check("Hinweis „beides aus“ erscheint", await opt.is_visible("#fys-tablistsync-transfer-off"))
            await opt.screenshot(path=f"{SHOTS}/11-options-transfer-off.png", full_page=True)
            await opt.click("#fys-tablistsync-settings-form button[type=submit]")
            check("Beides aus: eigene Datei am Server gelöscht", bool(await wait_for(lambda: not own_files(), 30)))
            await opt.check("input[name=syncTabs]")
            await opt.check("input[name=syncBookmarks]")
            await opt.click("#fys-tablistsync-settings-form button[type=submit]")
            ok = await wait_for(lambda: (own_doc() or {}).get("inhalt") == ["tabs", "lesezeichen"], 30)
            check("Wieder eingeschaltet: Datei mit Tabs und Lesezeichen", bool(ok))

            # ---- Logout ----
            await opt.bring_to_front()
            await opt.reload()
            await opt.screenshot(path=f"{SHOTS}/08-options-connected.png", full_page=True)
            check("Einstellungen: keine Arbeitsbereich-Sektion", await opt.locator("#fys-tablistsync-workspaces").count() == 0)
            await opt.click("#fys-tablistsync-logout")
            ok = await wait_for(lambda: opt.is_visible("#fys-tablistsync-nc-form"), 10)
            check("Abmelden: zurück zum Anmeldeformular", bool(ok))
            check("Abmelden: eigene Datei am Server gelöscht", bool(await wait_for(lambda: not own_files(), 10)))
            log = open("/tmp/tls-e2e/access.log").read()
            check("Abmelden: App-Passwort in der Nextcloud widerrufen", "DELETE /ocs/v2.php/core/apppassword" in log)

            # 404s while polling the login flow are expected (= "not granted yet").
            errs = [l for l in logs if "error" in l.lower() and "Failed to load resource" not in l]
            check("Keine Fehler in Konsolen", not errs, errs[:5])
            await ctx.close()
    finally:
        server.terminate()
    print(f"\n{sum(1 for _, ok in results if ok)}/{len(results)} passed")


asyncio.run(main())
