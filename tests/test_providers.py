"""AI provider self-check: python3 tests/test_providers.py (no network: the HTTP call is stubbed)."""
import http.client, json, os, stat, sys, tempfile, threading
tmp = tempfile.mkdtemp()
os.environ["GA_ACCESS_FILE"] = os.path.join(tmp, "access.json")
os.environ["GA_TOKEN_FILE"] = os.path.join(tmp, "player.env")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.chdir(os.path.join(os.path.dirname(__file__), ".."))
import access, remote_server as rs
from http.server import ThreadingHTTPServer
rs.SETTINGS_FILE = os.path.join(tmp, "player.json")

calls = []
def fake_post(url, body, headers, timeout):
    calls.append((url, body, headers))
    if "anthropic" in url:
        return {"content": [{"type": "text", "text": "ok"}], "usage": {"input_tokens": 5, "output_tokens": 1}}
    if "openai" in url:
        return {"output": [{"type": "reasoning"}, {"type": "message", "content": [{"type": "output_text", "text": "ok"}]}],
                "usage": {"input_tokens": 10, "input_tokens_details": {"cached_tokens": 4}, "output_tokens": 2}}
    return {"candidates": [{"content": {"parts": [{"text": "hm", "thought": True}, {"text": "ok"}]}}], "usageMetadata": {"promptTokenCount": 7, "candidatesTokenCount": 1}}
rs.post_json = fake_post

srv = ThreadingHTTPServer(("127.0.0.1", 0), rs.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

def req(method, path, body=None, cookie=None, ctype="application/json"):
    c = http.client.HTTPConnection("127.0.0.1", srv.server_port)
    c.request(method, path, body, {"cookie": cookie, "content-type": ctype} if cookie else {"content-type": ctype})
    r = c.getresponse()
    return r.status, r.getheader("set-cookie") or "", r.read()

def join(code, name):
    return req("POST", "/i/" + code, "name=" + name, ctype="application/x-www-form-urlencoded")[1].split(";")[0]

owner = join(access.invite("owner"), "Owner")
guest = join(access.invite("guest"), "Friend")
api = lambda m, p, b=None, ck=owner: (lambda r: (r[0], json.loads(r[2])))(req(m, p, None if b is None else json.dumps(b), ck))

# Keys for each provider are checked by one call, saved side by side (600), and never returned.
keys = {"anthropic": "sk-ant-api03-" + "a" * 30, "openai": "sk-" + "b" * 30, "gemini": "AIza" + "c" * 30}
for p, k in keys.items():
    st, res = api("POST", "/api/claude/token", {"provider": p, "token": k})
    assert st == 200 and res["ok"], (p, res)
assert stat.S_IMODE(os.stat(os.environ["GA_TOKEN_FILE"]).st_mode) == 0o600
env = open(os.environ["GA_TOKEN_FILE"]).read()
assert all(f"{rs.PROVIDERS[p][0]}={k}" in env for p, k in keys.items()), env
assert calls[0][2]["x-api-key"] == keys["anthropic"] and calls[1][2]["authorization"] == "Bearer " + keys["openai"] and calls[2][2]["x-goog-api-key"] == keys["gemini"]
st, s = api("GET", "/api/claude/status")
assert s["keys"] == {"claude-code": False, "anthropic": True, "openai": True, "gemini": True}, s["keys"]
assert not any(k in json.dumps(s) for k in keys.values())
assert s["provider"] == "claude-code" and not s["hasToken"]

# Settings: provider + free-text model for APIs; junk rejected; guests stay on Claude Code haiku medium.
assert api("POST", "/api/claude/settings", {"provider": "openai", "model": "gpt-6.2-sol", "effort": "high"})[0] == 200
assert api("POST", "/api/claude/settings", {"provider": "openai", "model": "../x y", "effort": "high"})[0] == 400
assert api("POST", "/api/claude/settings", {"provider": "claude-code", "model": "gpt-6.2-sol", "effort": "high"})[0] == 400
assert api("POST", "/api/claude/settings", {"provider": "openai", "model": "gpt-6.2-sol", "effort": "low"}, guest)[0] == 403
st, s = api("GET", "/api/claude/status")
assert s["provider"] == "openai" and s["model"] == "gpt-6.2-sol" and s["hasToken"]
st, g = api("GET", "/api/claude/status", ck=guest)
assert g["provider"] == "claude-code" and g["model"] == "haiku" and "keys" in g

# A decision with OpenAI: reasoning effort sent, JSON answer parsed, usage counted.
calls.clear()
rs.player["game"] = {}
rs.post_json = lambda url, body, headers, timeout: (calls.append((url, body)), {"output": [{"type": "message", "content": [{"type": "output_text", "text": '{"choice": 2, "note": "n"}'}]}], "usage": {"input_tokens": 100, "input_tokens_details": {"cached_tokens": 60}, "output_tokens": 9}})[1]
st, ans = api("POST", "/api/claude/ask", {"kind": "move", "payload": {"options": [1, 2]}, "state": {}})
assert ans == {"choice": 2, "note": "n"}, ans
assert calls[0][1]["reasoning"] == {"effort": "high"} and calls[0][1]["model"] == "gpt-6.2-sol"
assert rs.player["game"]["cacheRead"] == 60 and rs.player["game"]["input"] == 40

# Gemini: medium sends no thinking level; thought parts are dropped.
api("POST", "/api/claude/settings", {"provider": "gemini", "model": "gemini-3.8-flash", "effort": "medium"})
rs.post_json = fake_post
calls.clear()
out, err = rs.run_claude("hi", "k", use={"provider": "gemini", "model": "gemini-3.8-flash", "effort": "medium"})
assert out == "ok" and calls[0][1]["generationConfig"] == {} and "gemini-3.8-flash:generateContent" in calls[0][0]
print("providers ok")
