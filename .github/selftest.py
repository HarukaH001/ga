"""Deploy gate: every AI prompt kind runs through ask() with a stub model, in a throwaway HOME.
Catches crashes like a NameError on one code path, which only show up when a player hits it (Cloudflare then says 502).
Run: HOME=$(mktemp -d) python3 -I .github/selftest.py  (from the repo root)"""
import os, sys
sys.path.insert(0, os.getcwd())
assert os.path.expanduser("~").startswith("/tmp/"), "run with a temporary HOME: this writes a fake key and games there"
sys.argv = ["selftest", "0"]
import remote_server as r

r.match_history.init()
r.save_token("anthropic", "sk-ant-api03-selftest")
r.run_claude = lambda *a, **k: ('{"note": "ok", "plan": "ok"}', "")  # no network
for kind in r.PROMPTS:
    if kind == "review":
        continue
    ans = r.ask(kind, {"step": kind}, {"history": []})
    assert ans.get("note") == "ok", (kind, ans)
r.recent_games()
print("selftest ok:", ", ".join(k for k in r.PROMPTS if k != "review"))

# /healthz answers the deploy on the Pi, but a request through the tunnel (cf-connecting-ip) gets the stealth 404.
import threading, urllib.request, urllib.error
from http.server import ThreadingHTTPServer
srv = ThreadingHTTPServer(("127.0.0.1", 0), r.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_port}/healthz"
assert "idle" in r.json.loads(urllib.request.urlopen(url, timeout=5).read())
try:
    urllib.request.urlopen(urllib.request.Request(url, headers={"cf-connecting-ip": "1.2.3.4"}), timeout=5)
    raise AssertionError("healthz must be 404 through the tunnel")
except urllib.error.HTTPError as e:
    assert e.code == 404, e.code
srv.shutdown()
print("healthz ok")

# A page with another API version gets 426 (it then reloads); the current version passes the version check.
r.access.lookup = lambda cookie: {"id": "selftest", "name": "selftest", "role": "owner", "google": False, "token": "t"}
srv = ThreadingHTTPServer(("127.0.0.1", 0), r.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_port}/api/claude/status"
for v, want in ((str(r.API_VERSION + 1), 426), (str(r.API_VERSION), 200)):
    try:
        code = urllib.request.urlopen(urllib.request.Request(url, headers={"x-ga-api": v}), timeout=5).status
    except urllib.error.HTTPError as e:
        code = e.code
    assert code == want, (v, code)
srv.shutdown()
print("api version", r.API_VERSION, "ok")
