"""Access gate self-check: python3 tests/test_access.py (starts remote_server.py on a free port, temp store)."""
import http.client, json, os, sys, tempfile, threading
os.environ["GA_ACCESS_FILE"] = os.path.join(tempfile.mkdtemp(), "access.json")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.chdir(os.path.join(os.path.dirname(__file__), ".."))
import access, remote_server
from http.server import ThreadingHTTPServer

srv = ThreadingHTTPServer(("127.0.0.1", 0), remote_server.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()


def req(method, path, body=None, cookie=None, ctype="application/json"):
    c = http.client.HTTPConnection("127.0.0.1", srv.server_port)
    h = {"cookie": cookie} if cookie else {}
    if body is not None:
        h["content-type"] = ctype
    c.request(method, path, body, h)
    r = c.getresponse()
    return r.status, r.getheader("set-cookie") or "", r.getheader("x-robots-tag"), r.read()


def join(code, name):
    st, ck, _, _ = req("POST", "/i/" + code, "name=" + name, ctype="application/x-www-form-urlencoded")
    assert st == 303, st
    return ck.split(";")[0]

# Strangers see nothing, on any method or path; responses carry noindex.
for m, p in (("GET", "/"), ("GET", "/index.html"), ("HEAD", "/game.js"), ("POST", "/api/claude/ask"), ("GET", "/api/me"), ("OPTIONS", "/"), ("GET", "/i/nope")):
    st, _, robots, _ = req(m, p, "{}" if m == "POST" else None)
    assert st == 404 and robots == "noindex, nofollow", (m, p, st)

owner = join(access.invite("owner"), "Haruka")
assert req("GET", "/", cookie=owner)[0] == 200
assert json.loads(req("GET", "/api/me", cookie=owner)[3])["role"] == "owner"
url = json.loads(req("POST", "/api/access/invite", "{}", cookie=owner)[3])["url"]
code = url.rsplit("/", 1)[1]
assert len(code) == 8 and req("GET", "/i/" + code)[0] == 200
guest = join(code, "Friend")
assert req("POST", "/i/" + code, "name=Again", ctype="application/x-www-form-urlencoded")[0] == 404  # one use

me = json.loads(req("GET", "/api/me", cookie=guest)[3])
assert me["role"] == "guest" and me["locked"] == {"model": "haiku", "effort": "medium"}
st = json.loads(req("GET", "/api/claude/status", cookie=guest)[3])
assert (st["model"], st["effort"]) == ("haiku", "medium"), st
for p in ("/api/claude/settings", "/api/claude/token", "/api/access/invite"):
    assert req("POST", p, '{"model":"opus","effort":"high"}', cookie=guest)[0] == 403, p
assert json.loads(req("POST", "/api/claude/review", "{}", cookie=guest)[3])["skipped"]

gid = [u["id"] for u in json.loads(req("GET", "/api/access", cookie=owner)[3])["users"] if u["role"] == "guest"][0]
assert json.loads(req("POST", "/api/access/revoke", json.dumps({"id": gid}), cookie=owner)[3])["removed"] == 1
assert req("GET", "/", cookie=guest)[0] == 404
print("access ok")
