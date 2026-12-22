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
assert req("GET", "/i/" + code, cookie=guest)[0] == 303 and req("GET", "/i/" + code)[0] == 404  # used link: signed in -> game

# Log out: this device's session is gone and the cookie is cleared; other devices are untouched.
tmp_dev = join(json.loads(req("POST", "/api/access/invite", "{}", cookie=owner)[3])["url"].rsplit("/", 1)[1], "Temp")
st, hdrs = req("POST", "/api/logout", "{}", cookie=tmp_dev)[0], req("POST", "/api/logout", "{}", cookie=tmp_dev)
assert st == 200 and hdrs[0] == 404 and req("GET", "/api/me", cookie=tmp_dev)[0] != 200
assert req("GET", "/api/me", cookie=owner)[0] == 200
me = json.loads(req("GET", "/api/me", cookie=guest)[3])
assert me["role"] == "guest" and me["locked"] == {"provider": "claude-code", "model": "haiku", "effort": "medium"}
st = json.loads(req("GET", "/api/claude/status", cookie=guest)[3])
assert (st["model"], st["effort"]) == ("haiku", "medium"), st
for p in ("/api/claude/settings", "/api/claude/token", "/api/access/invite"):
    assert req("POST", p, '{"model":"opus","effort":"high"}', cookie=guest)[0] == 403, p
remote_server.review = lambda data, uses: None  # no real AI call in this access test
assert json.loads(req("POST", "/api/claude/review", "{}", cookie=guest)[3]) == {"ok": True}  # every game reviews, guest too

# Device links: same player on another device, no name asked; guests may only link themselves.
dev = json.loads(req("POST", "/api/access/device", "{}", cookie=guest)[3])["url"].rsplit("/", 1)[1]
assert b"Friend" in req("GET", "/i/" + dev)[3]
guest2 = join(dev, "")
assert json.loads(req("GET", "/api/me", cookie=guest2)[3])["name"] == "Friend"
own_id = json.loads(req("GET", "/api/access", cookie=owner)[3])["users"]
assert sorted(u["devices"] for u in own_id) == [1, 2]
oid = [u["id"] for u in own_id if u["role"] == "owner"][0]
odev = json.loads(req("POST", "/api/access/device", json.dumps({"id": oid}), cookie=guest)[3])["url"].rsplit("/", 1)[1]
assert json.loads(req("GET", "/api/me", cookie=join(odev, ""))[3])["role"] == "guest"  # id ignored for guests

gid = [u["id"] for u in json.loads(req("GET", "/api/access", cookie=owner)[3])["users"] if u["role"] == "guest"][0]
assert json.loads(req("POST", "/api/access/revoke", json.dumps({"id": gid}), cookie=owner)[3])["removed"] == 3  # guest + 2 linked devices
assert req("GET", "/", cookie=guest)[0] == 404 and req("GET", "/", cookie=guest2)[0] == 404  # all devices
# Google: invite accepted with Google, then /auth/google alone signs in on a new device; strangers' Google is refused.
os.environ["GA_GOOGLE_CLIENT_ID"] = "cid"
access.google_claims = lambda cred: {"sub": cred, "email": cred + "@gmail.com", "given_name": "G" + cred}
assert req("GET", "/login")[0] == 200
assert req("GET", "/")[0] == 303 and req("POST", "/api/claude/ask", "{}")[0] == 404  # strangers: GET -> /login
assert req("GET", "/i/" + code)[0] == 303  # used link, signed out, Google on -> /login
g = json.loads(req("POST", "/api/access/invite", "{}", cookie=owner)[3])["url"].rsplit("/", 1)[1]
assert b"gsi/client" in req("GET", "/i/" + g)[3]
st, ck, _, _ = req("POST", "/auth/google", json.dumps({"credential": "u1", "code": g}))
assert st == 200 and ck.startswith("ga_session=")
st, ck2, _, _ = req("POST", "/auth/google", json.dumps({"credential": "u1"}))
me = json.loads(req("GET", "/api/me", cookie=ck2.split(";")[0])[3])
assert st == 200 and me["name"] == "Gu1" and me["role"] == "guest" and me["google"]
assert req("POST", "/auth/google", json.dumps({"credential": "stranger"}))[0] == 403
assert req("POST", "/auth/google", json.dumps({"credential": "stranger", "code": g}))[0] == 403  # invite used up
# An existing player links Google, then signs in with it elsewhere; a Google account can't be linked twice.
assert json.loads(req("POST", "/auth/google", json.dumps({"credential": "own"}), cookie=owner)[3])["ok"]
assert json.loads(req("GET", "/api/me", cookie=req("POST", "/auth/google", json.dumps({"credential": "own"}))[1].split(";")[0])[3])["role"] == "owner"
assert req("POST", "/auth/google", json.dumps({"credential": "u1"}), cookie=owner)[0] == 403
# GA_OWNER_EMAIL: only that Google account is owner; owner links die; other "owners" become guests.
os.environ["GA_OWNER_EMAIL"] = "Boss@gmail.com"
assert json.loads(req("GET", "/api/me", cookie=owner)[3])["role"] == "guest"  # owner made by link, not the owner's Google
assert req("POST", "/i/" + access.invite("owner"), "name=X", ctype="application/x-www-form-urlencoded")[0] == 404
boss = req("POST", "/auth/google", json.dumps({"credential": "boss"}))[1].split(";")[0]  # no invite needed
assert json.loads(req("GET", "/api/me", cookie=boss)[3])["role"] == "owner"
assert req("POST", "/api/access/invite", "{}", cookie=owner)[0] == 403
# Redirect mode (public https URL): Google POSTs a form; invite code comes from the ga_inv cookie; cookie set + 303 to the game.
os.environ["GA_PUBLIC_URL"] = "https://hangar.example"
assert 'data-ux_mode="redirect"' in req("GET", "/login")[3].decode() and "https://hangar.example/auth/google" in req("GET", "/login")[3].decode()
g2 = access.invite("guest")
st, ck, _, _ = req("POST", "/auth/google", "credential=r1&g_csrf_token=x", cookie="ga_inv=" + g2, ctype="application/x-www-form-urlencoded")
assert st == 303 and ck.startswith(access.COOKIE + "="), (st, ck)
assert json.loads(req("GET", "/api/me", cookie=ck.split(";")[0])[3])["name"] == "Gr1"
assert req("POST", "/auth/google", "credential=nobody", ctype="application/x-www-form-urlencoded")[0] == 403
del os.environ["GA_PUBLIC_URL"]
print("access ok")

# Google's g_state cookie (JSON) must not hide the session cookie after it.
assert access.cookie('cf_clearance=a; g_state={"i_l":0,"i_ll":1}; ga_session=TOK', "ga_session") == "TOK"
assert access.cookie("ga_session=", "ga_session") == "" and access.cookie(None, "ga_session") == ""
print("cookie ok")

# Logging out on a player's only device keeps the player: Google sign-in finds them again.
t = access.accept(access.invite(), "solo")
pid = access.lookup("ga_session=" + t)["id"]
assert access.google_login({"sub": "g-solo", "email": "solo@x"}, pid=pid) == "linked"
assert access.logout(t) and not access.lookup("ga_session=" + t)
t2 = access.google_login({"sub": "g-solo", "email": "solo@x"})
assert t2 and access.lookup("ga_session=" + t2)["id"] == pid
print("logout keeps player ok")
