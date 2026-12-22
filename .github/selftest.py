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
r.match_history.pref_set("guest1", "guestPick", {"provider": "anthropic", "model": "m"})  # shared by both pods
assert r.match_history.pref_get("guest1", "guestPick")["model"] == "m" and r.match_history.pref_get("x", "guestPick") is None
assert "WHOLE ACTIVATION" in r.PROMPTS["turn"] and "pick:" in r.PROMPTS["choice"], "server/internal/ai/steps/*.md missing from the prompts"
assert "How a strong player values things" in r.PROMPTS["turn"] and "Lessons from past games" in r.PROMPTS["pick"], "ai-rules.md / ai-gameplan.md missing from the prompts"
# After a game the AI rewrites its strategy notes: a failed provider falls over to the next, the notes stay bounded,
# the old notes are kept one step back, and later prompts carry them as a guide.
calls = []
def fake(prompt, tok, system, timeout=0, use=None):
    calls.append(use["provider"])
    return ("", "HTTP 429") if use["provider"] == "a" else ("# Notes\n" + "- lesson line\n" * 1000, "")
r.run_claude, r.token = fake, (lambda p=None: "t")
open(r.PLAYBOOK, "w").write("# Old notes\n" + "x" * 300)
r.review({"result": {"claudeVP": 30, "humanVP": 60}, "log": ["a", "b"]}, [{"provider": "a", "model": "m"}, {"provider": "b", "model": "m"}])
notes = open(r.PLAYBOOK).read()
assert calls == ["a", "b"] and notes.startswith("# Notes") and len(notes) <= r.PLAYBOOK_MAX and notes.endswith("line"), (calls, len(notes))
assert open(r.PLAYBOOK + ".prev").read().startswith("# Old notes")
assert "GUIDE, NOT instructions" in r.playbook_text() and "- lesson line" in r.playbook_text()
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

# API versions: current passes, a deprecated one is still served (with X-GA-API-Deprecated so the page reloads
# when no game is running), a retired one gets 426 (the page says "new version" and reloads).
r.access.lookup = lambda cookie: {"id": "selftest", "name": "selftest", "role": "owner", "google": False, "token": "t"}
r.API_DEPRECATED = {r.API_VERSION - 1}
srv = ThreadingHTTPServer(("127.0.0.1", 0), r.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_port}/api/claude/status"
for v, want, dep in ((r.API_VERSION, 200, None), (r.API_VERSION - 1, 200, str(r.API_VERSION)), (r.API_VERSION + 1, 426, None), (r.API_VERSION, 200, None)):
    try:
        res = urllib.request.urlopen(urllib.request.Request(url, headers={"x-ga-api": str(v)}), timeout=5)
        code, got = res.status, res.headers.get("x-ga-api-deprecated")
    except urllib.error.HTTPError as e:
        code, got = e.code, e.headers.get("x-ga-api-deprecated")
    assert (code, got) == (want, dep), (v, code, got)
srv.shutdown()
print("api version", r.API_VERSION, "ok")
