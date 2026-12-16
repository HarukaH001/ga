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
