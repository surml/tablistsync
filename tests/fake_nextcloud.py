"""
Fake Nextcloud for browser tests: status.php, Login Flow v2, WebDAV (PROPFIND/GET/PUT/MKCOL/DELETE),
app password revocation, plus a few test pages with favicons.
Usage: python3 fake_nextcloud.py PORT DATA_DIR
"""
import base64, json, os, secrets, sys, threading, urllib.parse
from email.utils import formatdate
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1])
DATA = sys.argv[2]
BASE = f"http://127.0.0.1:{PORT}"
USER = "heinz"
TOKENS = {}          # token -> granted?
APP_PASSWORDS = set()
LOCK = threading.Lock()
DAV_PREFIX = f"/remote.php/dav/files/{USER}/"

# Real 32x32 PNG favicon (generated, so Chrome accepts it).
def _make_icon():
    import struct, zlib
    w = h = 32
    rows = b"".join(b"\x00" + b"".join(b"\x2e\xa0\x43\xff" if 6 <= x < 26 and 6 <= y < 26 else b"\x00\x00\x00\x00" for x in range(w)) for y in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


ICON = _make_icon()


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        with open(os.path.join(DATA, "..", "access.log"), "a") as f:
            f.write(f"{self.command} {self.path} {a[1] if len(a) > 1 else ''}\n")

    def send(self, status, body=b"", ctype="text/plain", headers=None):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def authed(self):
        h = self.headers.get("Authorization", "")
        if not h.startswith("Basic "):
            return False
        user, _, pw = base64.b64decode(h[6:]).decode().partition(":")
        return user == USER and pw in APP_PASSWORDS

    def dav_path(self):
        p = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        rel = p[len(DAV_PREFIX):].strip("/")
        full = os.path.normpath(os.path.join(DATA, rel))
        assert full.startswith(os.path.normpath(DATA))
        return rel, full

    # ---------------- routing ----------------
    def route(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/status.php":
            return self.send(200, json.dumps({"installed": True, "maintenance": False, "version": "30.0.0", "productname": "Nextcloud"}), "application/json")
        if path == "/index.php/login/v2" and self.command == "POST":
            t = secrets.token_hex(8)
            TOKENS[t] = False
            return self.send(200, json.dumps({"poll": {"token": t, "endpoint": BASE + "/index.php/login/v2/poll"}, "login": f"{BASE}/index.php/login/v2/flow/{t}"}), "application/json")
        if path.startswith("/index.php/login/v2/flow/"):
            t = path.rsplit("/", 1)[1]
            return self.send(200, f'<!doctype html><title>Nextcloud Login</title><h1>Fake Nextcloud</h1><form method="post" action="/grant"><input type="hidden" name="token" value="{t}"><button id="grant">Zugriff gewähren</button></form>', "text/html; charset=utf-8")
        if path == "/grant" and self.command == "POST":
            t = urllib.parse.parse_qs(self.body().decode())["token"][0]
            TOKENS[t] = True
            return self.send(200, "<!doctype html><title>Granted</title><p>Account connected</p>", "text/html")
        if path == "/index.php/login/v2/poll" and self.command == "POST":
            t = urllib.parse.parse_qs(self.body().decode()).get("token", [""])[0]
            if TOKENS.get(t):
                del TOKENS[t]
                pw = "app-" + secrets.token_hex(6)
                APP_PASSWORDS.add(pw)
                return self.send(200, json.dumps({"server": BASE, "loginName": USER, "appPassword": pw}), "application/json")
            return self.send(404, "[]", "application/json")
        if path == "/ocs/v2.php/core/apppassword" and self.command == "DELETE":
            h = self.headers.get("Authorization", "")
            pw = base64.b64decode(h[6:]).decode().partition(":")[2] if h.startswith("Basic ") else ""
            APP_PASSWORDS.discard(pw)
            return self.send(200, '{"ocs":{}}', "application/json")
        if path.startswith("/page/"):
            name = path.rsplit("/", 1)[1]
            return self.send(200, f'<!doctype html><title>Testseite {name}</title><link rel="icon" href="/favicon.png"><h1>{name}</h1>', "text/html; charset=utf-8")
        if path == "/favicon.png":
            return self.send(200, ICON, "image/png")
        if path.startswith(DAV_PREFIX.rstrip("/")):
            if not self.authed():
                return self.send(401, "unauthorized", headers={"WWW-Authenticate": 'Basic realm="Nextcloud"'})
            return self.dav()
        return self.send(404, "not found")

    def dav(self):
        rel, full = self.dav_path()
        m = self.command
        if m == "PROPFIND":
            self.body()
            if not os.path.exists(full):
                return self.send(404)
            items = [(rel, full)]
            if os.path.isdir(full) and self.headers.get("Depth", "1") != "0":
                items += [(f"{rel}/{n}".strip("/"), os.path.join(full, n)) for n in sorted(os.listdir(full))]
            parts = []
            for r, f in items:
                isdir = os.path.isdir(f)
                href = urllib.parse.quote(DAV_PREFIX + r + ("/" if isdir and r else ""))
                st = os.stat(f)
                props = "<d:resourcetype><d:collection/></d:resourcetype>" if isdir else f"<d:resourcetype/><d:getcontentlength>{st.st_size}</d:getcontentlength>"
                parts.append(f'<d:response><d:href>{href}</d:href><d:propstat><d:prop>{props}<d:getetag>&quot;{int(st.st_mtime_ns)}&quot;</d:getetag><d:getlastmodified>{formatdate(st.st_mtime, usegmt=True)}</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>')
            xml = '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">' + "".join(parts) + "</d:multistatus>"
            return self.send(207, xml, "application/xml; charset=utf-8")
        if m == "GET":
            if not os.path.isfile(full):
                return self.send(404)
            with open(full, "rb") as f:
                return self.send(200, f.read(), "application/json")
        if m == "PUT":
            data = self.body()
            if not os.path.isdir(os.path.dirname(full)):
                return self.send(409, "parent missing")
            existed = os.path.exists(full)
            with open(full, "wb") as f:
                f.write(data)
            return self.send(204 if existed else 201)
        if m == "MKCOL":
            if os.path.exists(full):
                return self.send(405)
            os.makedirs(full)
            return self.send(201)
        if m == "DELETE":
            if os.path.isfile(full):
                os.remove(full)
                return self.send(204)
            return self.send(404)
        return self.send(405)

    def do_GET(self): self.route()
    def do_POST(self): self.route()
    def do_PUT(self): self.route()
    def do_DELETE(self): self.route()
    def do_MKCOL(self): self.route()
    def do_PROPFIND(self): self.route()
    def do_HEAD(self): self.route()


os.makedirs(DATA, exist_ok=True)
ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
