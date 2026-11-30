# Tab-List Sync (WebDAV)

Zeigt die offenen Tabs, die Lesezeichen und den Verlauf deiner anderen Geräte als Liste – über deine eigene Nextcloud oder einen WebDAV-Server, optional verschlüsselt. Nichts wird **gespiegelt**: Du entscheidest selbst, was du öffnest.

Hersteller: furioSys · Version 2.3.0.2 (Sicherheit) · Lizenz: GPL-3.0-or-later (siehe `LICENSE`)

## Installation (Vivaldi, Windows/Linux/macOS)

1. ZIP-Datei entpacken. Sie enthält immer den Ordner `fys-tablistsync` (ohne Versionsnummer); diesen an einem festen Ort ablegen.
2. In Vivaldi `vivaldi://extensions` öffnen und oben rechts den **Entwicklermodus** einschalten.
3. **Entpackte Erweiterung laden** wählen und den Ordner mit der `manifest.json` auswählen.
4. Auf jedem weiteren Gerät wiederholen.

**Update:** Den Ordner `fys-tablistsync` aus der neuen ZIP über den bestehenden Ordner kopieren (überschreiben), dann in `vivaldi://extensions` bei der Erweiterung auf **Neu laden** klicken. Die Einstellungen bleiben erhalten. Wichtig: immer am selben Ort überschreiben – der Browser leitet die Kennung einer entpackten Erweiterung vom Ordnerpfad ab. Ein anderer Ordner gilt als neue Erweiterung: Einstellungen und Anmeldung fehlen dann, und das Gerät erscheint bei den anderen als neues Gerät. Ab 2.0 braucht die Erweiterung zusätzlich das Recht, Lesezeichen zu lesen, ab 2.1 den Verlauf.

**Neu in 2.3.0.2 (Sicherheit):** Nur noch Server mit `https://` (`http://` nur für `localhost` und `127.0.0.1`). Eine bestehende Verbindung über `http://` funktioniert nicht mehr: abmelden und mit `https://` neu verbinden. Bei eingeschalteter Verschlüsselung werden unverschlüsselte Listen anderer Geräte nicht mehr angezeigt. Der Verlauf ist bei neuen Installationen ab Werk aus. Die Passphrase kann auf Wunsch nur bis zum Schließen des Browsers gemerkt werden.

## Einrichtung

1. Die Einstellungen der Erweiterung öffnen (Zahnrad im Erweiterungsfenster).
2. Die Adresse deiner Nextcloud eintragen, z. B. `cloud.example.com`, und **Mit Nextcloud verbinden** klicken. Vivaldi fragt einmal nach dem Zugriff auf diese Adresse; bitte erlauben.
3. Es öffnet sich deine Nextcloud. Anmelden und **Zugriff gewähren** klicken. Der Tab schließt sich danach von selbst, das App-Passwort wird automatisch angelegt.
4. Einen **Gerätenamen** vergeben, z. B. den Rechnernamen, und speichern.
5. Optional: Verschlüsselung einschalten und eine **gemeinsame Passphrase** eintragen. Sie muss auf allen Geräten gleich sein.
6. Optional: Unter **Übertragen** festlegen, ob dieses Gerät seine **Tabs**, **Lesezeichen** und seinen **Verlauf** überträgt (Standard: Tabs und Lesezeichen, Verlauf aus) und wie viel Verlauf (Standard: 7 Tage, höchstens 500 Links). Ist alles aus, werden die Dateien dieses Geräts vom Server gelöscht.
7. Optional: Unter **Darstellung** die Farben wählen: „Wie Browser bzw. System“ (Standard), „Hell“ oder „Dunkel“.

Andere WebDAV-Server (NAS usw.) richtest du unter „Anderer WebDAV-Server“ mit Adresse, Benutzer und Passwort ein. Erlaubt sind nur Adressen mit `https://`, damit Passwort und Daten nie unverschlüsselt durchs Netz gehen.

## Bedienung

- **Klick auf das Symbol:** Pro anderem Gerät gibt es einen Reiter. Darunter wählst du **Tabs**, **Lesezeichen** oder **Verlauf**; die Wahl wird gemerkt. Beim Verlauf ist jeder Tag eine Kachel (Heute, Gestern, Datum), jede Seite steht einmal mit der Uhrzeit des letzten Besuchs. Bei Tabs ist jedes Fenster eine Kachel, bei Lesezeichen jeder oberste Ordner (Lesezeichenleiste, Weitere Lesezeichen …); Unterordner klappst du per Klick auf. Die Liste erscheint sofort und aktualisiert sich im Hintergrund.
- **Rechtsklick (oder Menütaste)** auf Eintrag, Ordner oder Kachel: als Tab, als Hintergrund-Tab, in neuem oder privatem Fenster öffnen; Link bzw. Titel und Link (Text oder Markdown) kopieren; **in die Lesezeichen importieren** (Zielordner wählen; gleichnamige Ordner werden zusammengeführt, gleiche Lesezeichen ausgelassen, gleiche Titel mit anderer Adresse umbenannt). Bei mehreren Tabs fragt die Erweiterung vorher nach. Bei aktiver Suche gilt nur, was als Treffer sichtbar ist.
- **Lupe oben (oder Strg+F):** blendet die Suchzeile ein. Gesucht wird in Titel und Adresse aller Geräte und aller Ansichten, mehrere Wörter müssen alle vorkommen. An Geräte-Reitern und Ansichten steht die Zahl der Treffer, Treffer sind fett hervorgehoben. Esc oder ein zweiter Klick auf die Lupe schließt die Suche.
- **⟳ oben neben dem Zahnrad:** Jetzt synchronisieren – lädt die eigene Liste hoch und holt sofort die der anderen Geräte.
- **Kleines Browserfenster:** Die Liste passt sich der Höhe des Erweiterungsfensters an; Kopf, Geräte-Reiter und Ansichten bleiben sichtbar, nur die Liste scrollt.
- **Graues, blasses Icon:** Das andere Gerät kannte für die Seite kein Icon; angezeigt wird das Icon aus deinem eigenen Browser.
- **Klick auf einen Eintrag:** Er öffnet sich als neuer Tab.
- **Strg-Klick oder Mittelklick:** Der Tab öffnet sich im Hintergrund, die Liste bleibt offen.
- **Grauer Reiter:** Das Gerät war länger als 7 Tage nicht aktiv. Unten im Reiter kannst du es entfernen.

Hochgeladen wird alle 5 Minuten (einstellbar) und 30 Sekunden nach der letzten Tab- oder Lesezeichen-Änderung, aber nur, wenn sich etwas geändert hat. Der Verlauf liegt in einer eigenen Datei (`tab-list-sync/verlauf/<Geräte-ID>.json`) und wird nur im Intervall, über „Jetzt synchronisieren“ und 30 Sekunden nach dem Löschen von Verlauf übertragen; Tabs und Lesezeichen warten nie auf ihn. Ein Lebenszeichen gibt es mindestens alle 6 Stunden.

## Dateien auf dem Server

Im Ordner `tab-list-sync/` liegt **pro Gerät eine JSON-Datei**, benannt nach der Geräte-ID. Jedes Gerät schreibt nur seine eigene Datei, deshalb gibt es keine Schreibkonflikte.

```json
{
  "geraet": { "name": "Büro-PC", "id": "6f1c2a90-…", "browser": "Vivaldi", "system": "Windows" },
  "format": "fys-tablistsync/1",
  "aktualisiert": "2026-11-28T14:05:12Z",
  "verschluesselt": false,
  "inhalt": [ "tabs", "lesezeichen" ],
  "arbeitsbereiche": [
    { "fenster": 1, "id": null, "name": null, "tabs": [
      { "url": "https://verein.example.org/", "titel": "verein.example.org", "angeheftet": true, "icon": "verein.example.org" }
    ] }
  ],
  "lesezeichen": [
    { "ordner": "Lesezeichenleiste", "id": "1", "eintraege": [
      { "url": "https://verein.example.org/", "titel": "verein.example.org", "icon": "verein.example.org", "id": "412" },
      { "ordner": "Kunden", "id": "377", "eintraege": [] }
    ] }
  ],
  "icons": { "verein.example.org": "data:image/png;base64,…" }
}
```

`inhalt` sagt, was das Gerät überträgt; Geräte mit Version 1.x haben das Feld nicht und übertragen nur Tabs. Ist die Verschlüsselung eingeschaltet, bleiben `geraet`, `aktualisiert` und `inhalt` lesbar. Tabs, Lesezeichen und Icons stehen dann verschlüsselt in `daten` (AES-256-GCM, Schlüssel per PBKDF2 aus der Passphrase).

## Gut zu wissen

- **Farben:** „Wie Browser bzw. System“ übernimmt hell/dunkel und die Akzentfarbe des Systems. Die individuellen Farben eines Vivaldi-Themes gibt Vivaldi nicht an Erweiterungen weiter.
- **Arbeitsbereiche:** Aktuelle Vivaldi-Versionen zeigen Erweiterungen nur die Tabs des **Standard-Arbeitsbereichs**. Nur diese werden übertragen, als **eine Kachel pro Fenster**; das zuletzt aktive Fenster steht zuerst. Sobald Vivaldi eine Schnittstelle für Arbeitsbereiche anbietet, wird die Erweiterung angepasst.
- **Lesezeichen:** Übertragen werden alle Ordner außer dem Vivaldi-Papierkorb (erkannt am Namen „Papierkorb“/„Trash“). Bookmarklets (`javascript:`), interne Adressen und Trennlinien werden ausgelassen, leere Ordner nicht angezeigt. Kurznamen (Nicknames) und Beschreibungen von Vivaldi-Lesezeichen gibt Vivaldi nicht an Erweiterungen weiter; Speed Dials erscheinen als normale Ordner. Icons gibt es nur für Seiten, die ein Gerät schon besucht hat.
- **Ältere Geräte:** Geräte mit Version 1.x zeigen weiter die Tabs; ihr Reiter „Lesezeichen“ meldet „überträgt keine Lesezeichen“, Geräte vor 2.1 beim Reiter „Verlauf“ „überträgt keinen Verlauf“.
- **Kein Upload beim Beenden.** Der Stand auf dem Server ist aber höchstens etwa 30 Sekunden alt.
- **Verschlüsselung:** AES-256-GCM, Schlüssel per PBKDF2-SHA-256 (600 000 Iterationen) aus der Passphrase. Ohne Verschlüsselung liegen Tabs, Lesezeichen und Verlauf im Klartext auf dem Server. Gerätename, Browser, System und Zeitpunkt sind immer lesbar. Ist die Verschlüsselung an, zeigt die Erweiterung nur Listen anderer Geräte, die mit derselben Passphrase verschlüsselt sind.
- **App-Passwort und Passphrase** liegen, wie bei jeder Erweiterung, im Browserprofil. Wer möchte, lässt die Passphrase nur bis zum Schließen des Browsers merken und gibt sie danach neu ein. Beim Abmelden werden die abgeleiteten Schlüssel gelöscht, auf Wunsch auch die Passphrase. Das App-Passwort kannst du in der Nextcloud unter *Persönliche Einstellungen → Sicherheit* jederzeit widerrufen. **Abmelden** in der Erweiterung widerruft es automatisch.
- **Profil kopiert?** Dann unter *Status & Wartung* eine **neue Geräte-ID** erzeugen.
- **Weitere Chromium-Browser** (Chrome, Edge, Brave) funktionieren auch, dort ohne Arbeitsbereiche. Android und iOS werden nicht unterstützt.

## Testcheckliste für deine Nextcloud

Version 2.0 gilt als fertig, wenn alle Punkte bei dir funktionieren (die ersten elf stammen aus 1.x):

- [ ] Gerät A: Verbinden über die Nextcloud-Freigabe klappt, der Anmelde-Tab schließt sich.
- [ ] In der Nextcloud liegt unter `tab-list-sync/` eine JSON-Datei, die URLs sind im Editor lesbar.
- [ ] Gerät B: genauso verbinden und einen anderen Gerätenamen vergeben.
- [ ] Auf A erscheint B als Reiter und umgekehrt. Das eigene Gerät erscheint nicht.
- [ ] Jedes Fenster erscheint als Kachel: Die erste ist aufgeklappt, beim Aufklappen einer anderen schließen sich die übrigen.
- [ ] Die Kacheln zeigen die ersten Tab-Titel des jeweiligen Fensters.
- [ ] Ein Tab auf B öffnen: Nach etwa 1 Minute erscheint er beim Öffnen der Liste auf A.
- [ ] Klick öffnet im Vordergrund, Strg-Klick und Mittelklick im Hintergrund.
- [ ] Die Favicons werden angezeigt.
- [ ] Verschlüsselung auf A einschalten: B ohne Passphrase zeigt einen Hinweis, mit derselben Passphrase die Liste.
- [ ] Abmelden: Das App-Passwort verschwindet in der Nextcloud unter *Sicherheit*.
- [ ] Lesezeichen: Auf A erscheint unter dem Reiter von B die Ansicht „Lesezeichen“ mit Lesezeichenleiste und weiteren Ordnern als Kacheln.
- [ ] Unterordner lassen sich aufklappen, Klick und Strg-Klick öffnen Lesezeichen wie Tabs.
- [ ] Ein neues Lesezeichen auf B erscheint nach etwa 1 Minute auf A.
- [ ] Der Vivaldi-Papierkorb erscheint nicht; Speed-Dial-Ordner erscheinen als Ordner.
- [ ] Die gewählte Ansicht (Tabs/Lesezeichen) bleibt beim nächsten Öffnen erhalten.
- [ ] Auf B „Lesezeichen übertragen“ ausschalten: A zeigt „überträgt keine Lesezeichen“.
- [ ] Verlauf: In der Nextcloud liegt `tab-list-sync/verlauf/<Geräte-ID>.json`; auf A zeigt der Reiter „Verlauf“ von B die Tage als Kacheln mit Uhrzeiten.
- [ ] Verlauf-Limits (Tage, Anzahl) wirken nach dem Speichern.
- [ ] Verlauf im Browser von B löschen: Nach etwa 1 Minute ist er auch auf A weg.
- [ ] Alles aus auf B: B verschwindet auf A.

Wenn etwas nicht klappt: In `vivaldi://extensions` bei der Erweiterung auf **Service Worker** klicken, die roten Zeilen aus der Konsole kopieren und mir schicken.

## Erweitern (Hooks)

| Hook | Typ | Zweck |
|---|---|---|
| `fys_tablistsync_tab_include` | Filter | einzelnen Tab vom Hochladen ausschließen |
| `fys_tablistsync_device_doc` | Filter | Gerätedatei vor dem Hochladen anpassen |
| `fys_tablistsync_device_loaded` | Filter | geladene Liste eines anderen Geräts anpassen |
| `fys_tablistsync_popup_devices` | Filter | Geräte und Reihenfolge im Erweiterungsfenster |
| `fys_tablistsync_bookmark_include` | Filter | einzelnes Lesezeichen oder ganzen Ordner vom Hochladen ausschließen |
| `fys_tablistsync_bookmarks_tree` | Filter | gesammelten Lesezeichenbaum vor dem Hochladen anpassen |
| `fys_tablistsync_popup_views` | Filter | Ansichten unter dem Geräte-Reiter (Tabs, Lesezeichen) und Reihenfolge |
| `fys_tablistsync_history_include` | Filter | einzelne Seite vom Hochladen des Verlaufs ausschließen |
| `fys_tablistsync_history_doc` / `fys_tablistsync_history_loaded` | Filter | Verlaufsdatei vor dem Hochladen bzw. nach dem Laden anpassen |
| `fys_tablistsync_after_history_upload` | Aktion | nach dem Hochladen des Verlaufs |
| `fys_tablistsync_menu_items` | Filter | Einträge des Kontextmenüs ergänzen oder entfernen |
| `fys_tablistsync_popup_entry` | Filter | gerenderten Eintrag oder Ordner anpassen (Datenattribute `data-fys-kind`, `-device`, `-ref`), z. B. für ein Kontextmenü |
| `fys_tablistsync_after_upload` / `fys_tablistsync_after_download` | Aktion | nach dem Hochladen bzw. Herunterladen |

Übersetzungen liegen in `_locales/de` und `_locales/en`. Alle Browserzugriffe laufen über `src/core/browser.js`; dort setzt eine spätere Firefox-Version an.

## Lizenz

Copyright (C) 2026 furioSys

Dieses Programm ist freie Software: Du kannst es unter den Bedingungen der GNU General Public License, wie von der Free Software Foundation veröffentlicht, weitergeben und/oder ändern, entweder gemäß Version 3 der Lizenz oder (nach deiner Wahl) jeder späteren Version. Es wird in der Hoffnung verbreitet, dass es nützlich ist, aber OHNE JEDE GEWÄHRLEISTUNG. Den vollständigen Lizenztext findest du in der Datei `LICENSE`.
