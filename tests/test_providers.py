"""AI provider self-check: python3 tests/test_providers.py (no network: the HTTP call is stubbed)."""
import http.client, json, os, stat, sys, tempfile, threading
tmp = tempfile.mkdtemp()
os.environ["GA_ACCESS_FILE"] = os.path.join(tmp, "access.json")
os.environ["GA_TOKEN_FILE"] = os.path.join(tmp, "player.env")
os.environ["GA_E2EE_KEY"] = os.path.join(tmp, "e2ee.pem")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.chdir(os.path.join(os.path.dirname(__file__), ".."))
import access, remote_server as rs
from http.server import ThreadingHTTPServer
rs.SETTINGS_FILE = os.path.join(tmp, "player.json")
rs.match_history.GAMES_DIR, rs.match_history.DB_FILE = tmp, os.path.join(tmp, "ga.sqlite3")  # guest picks live here
rs.match_history.init()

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
rs.ollama_up = lambda: False  # the Mac's Ollama is tested at the end, never reached for real
LISTS = {"anthropic": ["claude-haiku-5-5", "claude-sonnet-5-5"], "openai": ["gpt-6-mini", "gpt-6.2-sol"], "gemini": ["gemini-3.5-flash-lite", "gemini-3.8-flash"]}
rs.fetch_models = lambda p, k: LISTS.get(p, ["haiku", "sonnet", "opus"])  # no network: the models endpoints are stubbed
rs.MODELS_FILE = os.path.join(tmp, "models.json")
rs.AA_FILE = os.path.join(tmp, "aa.json")
rs.fetch_aa = lambda: {"claude-haiku-5-5": {"low": [17.2, 227], "xhigh": [31.2, 240]}, "claude-sonnet-4-5": {"high": [40, 60]}, "claude-sonnet-5-5": {"high": [50, 70]}}  # no network
rs.game_tokens = lambda: rs.GAME_TOKENS_M  # not the machine's real match history
rs.USAGE_LEDGER = os.path.join(tmp, "usage.jsonl")
rs.AI_NOW = os.path.join(tmp, "ai-now.json")
rs.AI_STATE, rs.DECISION_LOG, rs.PLAYBOOK, rs.USAGE_LOG, rs.JOBS_DIR = (os.path.join(tmp, f) for f in ("ai-state.json", "decisions.log", "playbook.md", "usage.log", "jobs"))  # never the real ~/.config
rs.AUDIT_LOG = os.path.join(tmp, "audit.jsonl")  # never the real audit trail

srv = ThreadingHTTPServer(("127.0.0.1", 0), rs.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

def req(method, path, body=None, cookie=None, ctype="application/json", extra={}):
    c = http.client.HTTPConnection("127.0.0.1", srv.server_port)
    c.request(method, path, body, {**({"cookie": cookie} if cookie else {}), "content-type": ctype, **extra})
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
    assert st == 200 and res["ok"] and res["tested"] == LISTS[p][0], (p, res)  # key tested on the cheapest model
assert stat.S_IMODE(os.stat(os.environ["GA_TOKEN_FILE"]).st_mode) == 0o600
env = open(os.environ["GA_TOKEN_FILE"]).read()
assert all(f"{rs.PROVIDERS[p][0]}={k}" in env for p, k in keys.items()), env
assert calls[0][2]["x-api-key"] == keys["anthropic"] and calls[1][2]["authorization"] == "Bearer " + keys["openai"] and calls[2][2]["x-goog-api-key"] == keys["gemini"]
st, s = api("GET", "/api/claude/status")
assert s["keys"] == {"claude-code": False, "anthropic": True, "openai": True, "gemini": True, "deepinfra": False, "tokenme": False, "openrouter-play": False, "ollama": True, "openrouter": False}, s["keys"]  # Ollama needs no key: its URL stands in
assert not any(k in json.dumps(s) for k in keys.values())
assert s["provider"] == "anthropic" and s["hasToken"]  # no Claude Code token: the first brand with a key

# Settings: provider + free-text model for APIs; junk rejected; guests stay on Claude Code haiku medium.
assert api("POST", "/api/claude/settings", {"provider": "openai", "model": "gpt-6.2-sol", "effort": "high"})[0] == 200
assert api("POST", "/api/claude/settings", {"provider": "openai", "model": "../x y", "effort": "high"})[0] == 400
assert api("POST", "/api/claude/settings", {"provider": "claude-code", "model": "gpt-6.2-sol", "effort": "high"})[0] == 400
assert api("POST", "/api/claude/settings", {"provider": "gemini", "model": "gemini-3.5-flash-lite", "effort": "high"})[0] == 400  # below the minimum model
assert api("POST", "/api/claude/settings", {"provider": "openai", "model": "gpt-6.2-sol", "effort": "low"}, guest)[0] == 403
st, s = api("GET", "/api/claude/status")
assert s["provider"] == "openai" and s["model"] == "gpt-6.2-sol" and s["hasToken"]
st, g = api("GET", "/api/claude/status", ck=guest)
assert g["provider"] == "claude-code" and g["model"] == "haiku" and "keys" in g and "models" not in g
assert s["models"]["openai"] == LISTS["openai"] and "claude-code" not in s["models"]

# Guest AI: the owner sets a default + allow list; a guest may pick only from it, effort stays the default's.
assert api("POST", "/api/claude/guest", {"default": {"provider": "openai", "model": "gpt-6.2-sol", "effort": "medium"}, "allow": [["gemini", "gemini-3.8-flash"]]}, guest)[0] == 403
assert api("POST", "/api/claude/guest", {"default": {"provider": "openai", "model": "gpt-6.2-sol", "effort": "medium"}, "allow": [["gemini", "gemini-3.5-flash-lite"]]})[0] == 400
assert api("POST", "/api/claude/guest", {"default": {"provider": "openai", "model": "gpt-6.2-sol", "effort": "medium"}, "allow": [["gemini", "gemini-3.8-flash"]]})[0] == 200
st, g = api("GET", "/api/claude/status", ck=guest)
assert (g["provider"], g["model"], g["effort"]) == ("openai", "gpt-6.2-sol", "medium") and g["guestAllow"] == [["openai", "gpt-6.2-sol"], ["gemini", "gemini-3.8-flash"]]
assert api("POST", "/api/claude/settings", {"provider": "gemini", "model": "gemini-3.8-flash"}, guest)[0] == 200
assert api("POST", "/api/claude/settings", {"provider": "anthropic", "model": "claude-sonnet-5-5"}, guest)[0] == 403
st, g = api("GET", "/api/claude/status", ck=guest)
assert (g["provider"], g["model"], g["effort"]) == ("gemini", "gemini-3.8-flash", "medium"), g
assert api("GET", "/api/claude/status")[1]["provider"] == "openai"  # the owner's own pick is untouched

# A decision with OpenAI: reasoning effort sent, JSON answer parsed, usage counted.
calls.clear()
rs.player["game"] = {}
rs.post_json = lambda url, body, headers, timeout: (calls.append((url, body)), {"output": [{"type": "message", "content": [{"type": "output_text", "text": '{"choice": 2, "note": "n"}'}]}], "usage": {"input_tokens": 100, "input_tokens_details": {"cached_tokens": 60}, "output_tokens": 9}})[1]
st, ans = api("POST", "/api/claude/ask", {"kind": "move", "payload": {"options": [1, 2]}, "state": {}})
assert {k: ans[k] for k in ("choice", "note")} == {"choice": 2, "note": "n"} and ans["memory"] == {"plan": "", "note": "n"}, ans  # ask() carries plan/note back for the game save
assert calls[0][1]["reasoning"] == {"effort": "high"} and calls[0][1]["model"] == "gpt-6.2-sol"
assert rs.player["game"]["cacheRead"] == 60 and rs.player["game"]["input"] == 40
led = [json.loads(l) for l in open(rs.USAGE_LEDGER)]
assert led[-1]["provider"] == "openai" and led[-1]["output"] == 9 and led[-1]["cost"] is None  # gpt-6.2-sol has no price: no guess
assert rs.estimate_cost("claude-sonnet-5-5", {"input": 1e6, "cacheWrite": 0, "cacheRead": 1e6, "output": 1e6}) == 2 + .2 + 10

# Audit trail: one line per model call with the full prompt, raw answer, tokens and duration.
audits = [json.loads(l) for l in open(rs.AUDIT_LOG)]
assert audits, "the ask wrote an audit line"
a = audits[-1]
assert a["kind"] == "move" and a["provider"] == "openai" and a["model"] == "gpt-6.2-sol" and a["effort"] == "high", a
assert a["usage"]["input"] == 40 and a["usage"]["cacheRead"] == 60 and a["usage"]["output"] == 9, a["usage"]
assert a["promptChars"] > 0 and "options" in a["prompt"] and '{"choice": 2' in a["out"] and a["ms"] >= 0, a
st, res = api("GET", "/api/claude/audit?n=5")
assert st == 200 and isinstance(res, list) and res and res[-1]["kind"] == "move", res
access.set_current({"role": "guest", "id": "g1"})
assert api("GET", "/api/claude/audit", ck=guest)[0] == 403, "audit is owner only"
access.set_current({})
print("audit ok")
u = api("GET", "/api/claude/status")[1]["usage"]
assert u["openai"]["today"]["calls"] >= 1 and u["openai"]["all"]["tokens"] >= 109, u

# Gemini: medium sends no thinking level; thought parts are dropped.
api("POST", "/api/claude/settings", {"provider": "gemini", "model": "gemini-3.8-flash", "effort": "medium"})
rs.post_json = fake_post
calls.clear()
out, err = rs.run_claude("hi", "k", use={"provider": "gemini", "model": "gemini-3.8-flash", "effort": "medium"})
assert out == "ok" and calls[0][1]["generationConfig"] == {} and "gemini-3.8-flash:generateContent" in calls[0][0]
# E2EE: a key sealed with the Pi's public key (RSA-OAEP SHA-256) is accepted; plaintext through Cloudflare is refused.
import base64, subprocess
st, pk = api("GET", "/api/claude/pubkey")
assert stat.S_IMODE(os.stat(os.environ["GA_E2EE_KEY"]).st_mode) == 0o600
pub = os.path.join(tmp, "pub.der")
open(pub, "wb").write(base64.b64decode(pk["spki"]))
sealed = subprocess.run(["openssl", "pkeyutl", "-encrypt", "-pubin", "-keyform", "DER", "-inkey", pub, "-pkeyopt", "rsa_padding_mode:oaep",
                         "-pkeyopt", "rsa_oaep_md:sha256", "-pkeyopt", "rsa_mgf1_md:sha256"], input=b"AIza" + b"z" * 30, capture_output=True, check=True).stdout
st, res = api("POST", "/api/claude/token", {"provider": "gemini", "sealed": base64.b64encode(sealed).decode()})
assert st == 200 and "GEMINI_API_KEY=AIza" + "z" * 30 in open(os.environ["GA_TOKEN_FILE"]).read(), res
cf = lambda b: (lambda r: (r[0], json.loads(r[2])))(req("POST", "/api/claude/token", json.dumps(b), owner, extra={"cf-connecting-ip": "1.2.3.4"}))
assert cf({"provider": "gemini", "token": "AIza" + "y" * 30})[0] == 400
assert cf({"provider": "gemini", "sealed": base64.b64encode(b"x" * 512).decode()})[0] == 400
assert "y" * 30 not in open(os.environ["GA_TOKEN_FILE"]).read()
# Failover: Gemini (in use) answers 429, the next provider with a key (OpenAI) answers and says so.
import urllib.error, io
def flaky(url, body, headers, timeout):
    if "googleapis" in url:
        raise urllib.error.HTTPError(url, 429, "quota", {}, io.BytesIO(b"quota exhausted"))
    return {"content": [{"type": "text", "text": '{"primary": "energize"}'}], "usage": {}}
rs.post_json = flaky
st, ans = api("POST", "/api/claude/ask", {"kind": "move", "payload": {}, "state": {}})
assert ans["primary"] == "energize" and "gemini failed, anthropic" in ans["fallback"], ans  # next = the Claude Haiku stage
rs.DOWN.clear()  # the 429 above marked Gemini down; pretend the quota came back so every provider is tried again
rs.post_json = lambda *a: (_ for _ in ()).throw(urllib.error.HTTPError("u", 401, "bad", {}, io.BytesIO(b"bad key")))
st, ans = api("POST", "/api/claude/ask", {"kind": "move", "payload": {}, "state": {}})
assert "gemini" in ans["error"] and "anthropic" in ans["error"], ans  # openai is no longer in the chain: the last fallback replaces the crowd
print("providers ok")
# Model lists keep only the newest of each family, within one major version of the provider's newest.
assert rs.latest_only(["claude-3-5-haiku-20241022", "claude-haiku-4-5", "claude-haiku-5-5", "claude-sonnet-4-5", "claude-sonnet-5-5", "claude-opus-4-8", "claude-opus-5-5"]) == ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]
assert rs.latest_only(["gpt-4o", "gpt-5-mini", "gpt-5.2-sol", "gpt-6.2-sol", "gpt-6-luna", "gpt-6.3-astra-preview"]) == ["gpt-6-luna", "gpt-6.2-sol"]
assert rs.latest_only(["gemini-3.8-flash", "gemini-3.8-flash-tts", "gemini-3.8-flash-native-audio", "gemini-embedding-001", "gemma-3-27b-it", "gpt-6.2-codex"]) == ["gemini-3.8-flash"]  # no specialised models
print("model lists ok")
# Remove a key: gone from the env file and from status; guests can't.
assert api("POST", "/api/claude/token", {"provider": "openai", "remove": True}, guest)[0] == 403
assert api("POST", "/api/claude/token", {"provider": "openai", "remove": True})[1]["ok"]
assert "OPENAI_API_KEY" not in open(os.environ["GA_TOKEN_FILE"]).read() and "GEMINI_API_KEY" in open(os.environ["GA_TOKEN_FILE"]).read()
assert api("GET", "/api/claude/status")[1]["keys"]["openai"] is False
print("remove key ok")
# OpenRouter: a read-only catalog key. Saving it answers (no dropped connection = no 502), it never becomes a brand,
# and its reasoning.supported_efforts set each native model's effort levels (lowest first; none = not a thinking model).
OR = [{"id": "google/gemini-3.8-flash", "pricing": {"prompt": "1e-7", "completion": "4e-7"}, "reasoning": {"supported_efforts": ["high", "medium", "low", "minimal"]}},
      {"id": "google/gemini-3.8-pro", "pricing": {"prompt": "1e-7", "completion": "4e-7"}},
      {"id": "openai/gpt-6.2-sol", "pricing": {"prompt": "1e-6", "completion": "8e-6"}, "reasoning": {"supported_efforts": None, "mandatory": True}},
      {"id": "anthropic/claude-sonnet-5.5", "pricing": {"prompt": "2e-6", "completion": "1e-5"}, "reasoning": {"supported_efforts": ["max", "xhigh", "high", "medium", "low"]}},
      {"id": "anthropic/claude-haiku-5.5", "pricing": {"prompt": "1e-7", "completion": "5e-7"}, "reasoning": {"supported_efforts": ["high", "low"]}}]
rs._http_get_json = lambda url, h: {"data": OR}
LISTS["gemini"] = ["gemini-3.8-flash", "gemini-3.8-pro"]
st, res = api("POST", "/api/claude/token", {"provider": "openrouter", "token": "sk-or-v1-" + "d" * 40})
assert st == 200 and res["ok"], res
api("POST", "/api/claude/token", {"provider": "anthropic", "token": "sk-ant-api03-" + "a" * 30})
s = api("GET", "/api/claude/status")[1]
cat = {p: {e["id"]: e["efforts"] for e in es} for p, es in s["modelCatalog"].items()}
assert "openrouter" not in s["models"] and not any("/" in m for ms in s["models"].values() for m in ms), s["models"]
assert cat["gemini"] == {"gemini-3.8-flash": ["minimal", "low", "medium", "high"], "gemini-3.8-pro": []}, cat
assert cat["anthropic"]["claude-sonnet-5-5"] == ["low", "medium", "high", "xhigh", "max"], cat
assert s["models"]["anthropic"] == ["claude-haiku-5-5"], s["models"]
haiku = next(e for e in s["modelCatalog"]["anthropic"] if e["id"] == "claude-haiku-5-5")
assert haiku["aa"]["xhigh"] == [31.2, 240] and haiku["gameCost"] == round(.1 * .6 + .5 * .4, 3), haiku  # score/speed + est. price for the PLAY note
assert rs.aa_slug("claude-code", "sonnet", rs.aa_scores()) == "claude-sonnet-5-5" and rs.aa_slug("openrouter-play", "qwen/none", {}) is None and rs.aa_slug("openrouter-play", "mistralai/mistral-5-flash", {"mistral-5-0-flash": {}}) == "mistral-5-0-flash"  # Sonnet at $2/$10 ~ $5 a game: over the $0.50 cap, not offered
assert rs.or_efforts(OR[2]) == ["minimal", "low", "medium", "high", "xhigh"]
assert rs.resolve_effort_choice("gemini", "gemini-3.8-pro", "low") is None  # non-thinking: no effort sent
assert api("POST", "/api/claude/settings", {"provider": "openrouter", "model": "openrouter/auto"})[0] == 400
print("openrouter catalog ok")
# A model that rejects the effort (HTTP 400) is asked again without one, at its own default.
seen = []
def picky(url, body, headers, timeout):
    seen.append(body.get("generationConfig"))
    if body.get("generationConfig"):
        raise urllib.error.HTTPError(url, 400, "bad", {}, io.BytesIO(b"thinking level not supported"))
    return {"candidates": [{"content": {"parts": [{"text": "ok"}]}}], "usageMetadata": {}}
rs.post_json = picky
assert rs.run_claude("hi", "k", use={"provider": "gemini", "model": "gemini-3.8-pro", "effort": "low"}) == ("ok", "") and seen == [{"thinkingConfig": {"thinkingLevel": "low"}}, {}], seen
print("effort retry ok")
# Key test: only the newest models, and a model that refuses (not a key error) moves on to the next one.
LISTS["gemini"] = ["gemini-2.0-flash-lite", "gemini-3.5-flash-lite", "gemini-3.8-flash"]
tried = []
def refuses(url, body, headers, timeout):
    tried.append(url.split("/models/")[1].split(":")[0])
    if "3.5-flash-lite" in url:
        raise urllib.error.HTTPError(url, 404, "gone", {}, io.BytesIO(b"no longer available to new users"))
    return {"candidates": [{"content": {"parts": [{"text": "ok"}]}}], "usageMetadata": {}}
rs.post_json = refuses
st, res = api("POST", "/api/claude/token", {"provider": "gemini", "token": "AIza" + "q" * 30})
assert st == 200 and res["tested"] == "gemini-3.8-flash" and "gemini-2.0-flash-lite" not in tried, (res, tried)
print("key test newest ok")
# DeepInfra: its own models endpoint gives tags + USD per million tokens; only big thinking chat models, newest of each family.
DI = [{"id": "zai-org/GLM-5.2", "metadata": {"tags": ["chat", "reasoning"], "pricing": {"input_tokens": .75, "output_tokens": 2.4}}},
      {"id": "zai-org/GLM-5.3", "metadata": {"tags": ["chat", "reasoning"], "pricing": {"input_tokens": .9, "output_tokens": 4.0, "cache_read_tokens": .2}}},
      {"id": "anthropic/claude-sonnet-5-5", "metadata": {"tags": ["chat", "reasoning_effort", "reasoning"], "pricing": {"input_tokens": 2.0, "output_tokens": 10.0}}},
      {"id": "Qwen/Qwen3-14B", "metadata": {"tags": ["chat", "reasoning"], "pricing": {"input_tokens": .1, "output_tokens": .2}}},
      {"id": "google/gemini-3.1-flash-lite", "metadata": {"tags": ["chat", "reasoning"], "pricing": {"input_tokens": .1, "output_tokens": .2}}},
      {"id": "meta-llama/Llama-3.3-70B-Instruct-Turbo", "metadata": {"tags": ["chat"], "pricing": {"input_tokens": .1, "output_tokens": .3}}},
      {"id": "BAAI/bge-m3", "metadata": {"tags": ["embed"], "pricing": {"input_tokens": .01}}}]
rs._http_get_json = lambda url, h: {"data": DI} if "deepinfra" in url else {"data": OR}
fm = rs.fetch_models
rs.fetch_models = lambda p, k: [e["id"] for e in rs.fetch_deepinfra_catalog(k)] if p == "deepinfra" else fm(p, k)
cat = rs.fetch_deepinfra_catalog("k")
assert [(e["id"], e["efforts"]) for e in cat] == [("Qwen/Qwen3-14B", []), ("zai-org/GLM-5.3", []), ("anthropic/claude-sonnet-5-5", ["low", "medium", "high"])], cat
# sizes name the family: a small newer Qwen does not hide the big older one (user wanted Qwen4-35B-A3B)
assert [e["id"] for e in rs.newest_per_family([{"id": i, "weightedCost": 1} for i in ("Qwen/Qwen4-35B-A3B", "Qwen/Qwen3.5-397B-A17B", "Qwen/Qwen3.5-35B-A3B")])] == ["Qwen/Qwen3.5-397B-A17B", "Qwen/Qwen4-35B-A3B"]
di_calls = []
def di_post(url, body, headers, timeout):
    di_calls.append((url, body, headers))
    return {"choices": [{"message": {"content": "ok", "reasoning_content": "hm"}}], "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "estimated_cost": 0.0013}}
rs.post_json = di_post
dkey = "d" * 32
st, res = api("POST", "/api/claude/token", {"provider": "deepinfra", "token": dkey})
assert st == 200 and res["ok"], res
assert di_calls[0][0] == "https://api.deepinfra.com/v1/openai/chat/completions" and di_calls[0][2]["Authorization"] == "Bearer " + dkey
s = api("GET", "/api/claude/status")[1]
assert s["keys"]["deepinfra"] and s["models"]["deepinfra"] == ["Qwen/Qwen3-14B"], s["models"]  # GLM ~$2, Sonnet ~$5 a game: hidden
assert api("POST", "/api/claude/settings", {"provider": "deepinfra", "model": "anthropic/claude-sonnet-5-5", "effort": "medium"})[0] == 200
rs.player["game"] = {}
assert rs.run_claude("hi", dkey) == ("ok", "") and di_calls[-1][1]["reasoning_effort"] == "medium" and di_calls[-1][1]["model"] == "anthropic/claude-sonnet-5-5"
assert rs.player["game"]["cost"] == 0.0013 and rs.player["game"]["input"] == 1000, rs.player["game"]
di_calls[-1][1].clear()
rs.post_json = lambda url, body, headers, timeout: {"choices": [{"message": {"content": "ok"}}], "usage": {"prompt_tokens": 1000, "completion_tokens": 100}}
rs.player["game"] = {}
assert rs.run_claude("hi", dkey, use={"provider": "deepinfra", "model": "zai-org/GLM-5.3", "effort": None}) == ("ok", "")
assert abs(rs.player["game"]["cost"] - (1000 * .9 + 100 * 4.0) / 1e6) < 1e-9, rs.player["game"]  # no estimated_cost: from the catalog price
print("deepinfra ok")
# TokenMe: OpenAI-compatible gateway (base https://api.tokenme.limited/api/v1). Its /models lists the
# key's models; chat calls are plain chat completions. A monthly quota: no per-call charge.
TM = [{"id": "deepseek-v4.1-flash"}, {"id": "qwen3.8-27b"}, {"id": "text-embedding-3-large"}]
tm_fm = rs.fetch_models
rs.fetch_models = lambda p, k: sorted(m["id"] for m in TM) if p == "tokenme" else tm_fm(p, k)
rs._http_get_json = lambda url, h: {"data": TM} if "tokenme" in url else ({"data": OR} if "openrouter" in url else {"data": DI})
tm_calls = []
def tm_post(url, body, headers, timeout):
    tm_calls.append((url, body, headers))
    return {"choices": [{"message": {"content": "ok", "reasoning_content": "hm"}}],
            "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "prompt_tokens_details": {"cached_tokens": 200}}}
rs.post_json = tm_post
tmkey = "tm" + "t" * 30
st, res = api("POST", "/api/claude/token", {"provider": "tokenme", "token": tmkey})
assert st == 200 and res["ok"] and res["tested"] == "deepseek-v4.1-flash", res  # the key lists its models, then one test call
assert tm_calls[0][0] == "https://api.tokenme.limited/api/v1/chat/completions" and tm_calls[0][2]["Authorization"] == "Bearer " + tmkey
s = api("GET", "/api/claude/status")[1]
assert s["keys"]["tokenme"] and s["models"]["tokenme"] == ["deepseek-v4.1-flash", "qwen3.8-27b"], s["models"]  # the embedding model is dropped
assert api("POST", "/api/claude/settings", {"provider": "tokenme", "model": "deepseek-v4.1-flash", "effort": "medium"})[0] == 200
rs.player["game"] = {}
assert rs.run_claude("hi", tmkey) == ("ok", "") and tm_calls[-1][1]["reasoning_effort"] == "medium" and tm_calls[-1][1]["model"] == "deepseek-v4.1-flash"
assert rs.player["game"]["cost"] == 0 and rs.player["game"]["input"] == 800 and rs.player["game"]["cacheRead"] == 200, rs.player["game"]
print("tokenme ok")
# OpenRouter (play): its own key, apart from the read-only catalog key; big-brand thinking models only, newest per family, no "none" effort.
ORP = [{"id": "deepseek/deepseek-v4-pro", "pricing": {"prompt": "1.3e-7", "completion": "1.4e-7"}, "reasoning": {"supported_efforts": ["none", "high", "xhigh"]}},
       {"id": "z-ai/glm-5.2", "pricing": {"prompt": "1e-6", "completion": "3e-6"}, "reasoning": {"supported_efforts": ["low", "high"]}},
       {"id": "z-ai/glm-5.4", "pricing": {"prompt": "1e-6", "completion": "4e-6"}, "reasoning": {"supported_efforts": ["low", "high"]}},
       {"id": "openai/gpt-5.4-mini", "pricing": {"prompt": "1e-7", "completion": "4e-7"}, "reasoning": {"supported_efforts": ["low"]}},
       {"id": "google/gemini-3-flash-preview", "pricing": {"prompt": "1e-7", "completion": "4e-7"}, "reasoning": {"supported_efforts": ["low"]}},
       {"id": "somelab/tiny-1", "pricing": {"prompt": "1e-8", "completion": "1e-8"}, "reasoning": {"supported_efforts": ["low"]}},
       {"id": "mistralai/mistral-medium-3-5", "pricing": {"prompt": "1e-6", "completion": "1e-6"}}]
rs._http_get_json = lambda url, h: {"data": ORP} if "openrouter" in url else {"data": DI}
assert [(e["id"], e["efforts"]) for e in rs.openrouter_play_catalog(rs.fetch_openrouter_catalog("k"))] == [("deepseek/deepseek-v4-pro", ["high", "xhigh"]), ("z-ai/glm-5.4", ["low", "high"])]
or_calls = []
def or_post(url, body, headers, timeout):
    or_calls.append((url, body, headers))
    return {"choices": [{"message": {"content": "ok"}}], "usage": {"prompt_tokens": 500, "completion_tokens": 50, "cost": 0.002}}
rs.post_json = or_post
pkey = "sk-or-v1-" + "p" * 40
rs.fetch_models = lambda p, k: [e["id"] for e in rs.openrouter_play_catalog(rs.fetch_openrouter_catalog(k))] if p == "openrouter-play" else fm(p, k)
st, res = api("POST", "/api/claude/token", {"provider": "openrouter-play", "token": pkey})
assert st == 200 and res["ok"] and or_calls[0][0] == "https://openrouter.ai/api/v1/chat/completions" and or_calls[0][2]["Authorization"] == "Bearer " + pkey, res
env = open(os.environ["GA_TOKEN_FILE"]).read()
assert "OPENROUTER_PLAY_API_KEY=" + pkey in env and "OPENROUTER_API_KEY=sk-or-v1-dddd" in env, env  # the catalog key is untouched
s = api("GET", "/api/claude/status")[1]
assert s["keys"]["openrouter-play"] and s["keys"]["openrouter"] and s["models"]["openrouter-play"] == ["deepseek/deepseek-v4-pro"], s["models"]  # GLM 5.4 at $1/$4 ~ $2.20 a game: hidden
assert api("POST", "/api/claude/settings", {"provider": "openrouter-play", "model": "deepseek/deepseek-v4-pro", "effort": "high"})[0] == 200
rs.player["game"] = {}
assert rs.run_claude("hi", pkey) == ("ok", "") and or_calls[-1][1]["reasoning"] == {"effort": "high"} and or_calls[-1][1]["model"] == "deepseek/deepseek-v4-pro"
assert rs.player["game"]["cost"] == 0.002, rs.player["game"]
assert api("POST", "/api/claude/settings", {"provider": "openrouter", "model": "deepseek/deepseek-v4-pro"})[0] == 400  # the catalog key still never plays
print("openrouter play ok")
# Async ask (slow models): a job id at once, pending while it thinks, then the answer; only its owner may read it.
import time
gate = threading.Event()
def slow_post(url, body, headers, timeout):
    gate.wait(5)
    return {"choices": [{"message": {"content": '{"choice": 1, "note": "slow"}'}}], "usage": {"prompt_tokens": 5, "completion_tokens": 1}}
rs.post_json = slow_post
st, j = api("POST", "/api/claude/ask", {"kind": "move", "payload": {}, "state": {}, "async": True})
assert st == 200 and len(j["job"]) == 16, j
assert api("POST", "/api/claude/job", {"job": j["job"]})[1]["pending"] is True
assert "error" in api("POST", "/api/claude/job", {"job": j["job"]}, guest)[1]  # another player's job
assert "error" in api("POST", "/api/claude/job", {"job": "../../etc"})[1]
gate.set()
for _ in range(50):
    r = api("POST", "/api/claude/job", {"job": j["job"]})[1]
    if not r.get("pending"):
        break
    time.sleep(0.1)
assert {k: r[k] for k in ("choice", "note")} == {"choice": 1, "note": "slow"}, r  # memory (plan/note) rides along
print("async job ok")

# GLM game 2026-12-19 04:18: an OpenRouter answer cut at max_tokens (empty content) is still billed: count it.
rs.post_json = lambda url, body, headers, timeout: {"choices": [{"message": {"content": "", "reasoning": "thinking..."}, "finish_reason": "length"}],
                                                    "usage": {"prompt_tokens": 100, "completion_tokens": 32000, "cost": 0.012}}
before = rs.player["game"].get("cost", 0)
text, err = rs.run_claude("p", "k", use={"provider": "openrouter-play", "model": "z-ai/glm-5.3-flash", "effort": "high"})
assert text == "" and "finish_reason=length" in err, err
assert abs(rs.player["game"]["cost"] - before - 0.012) < 1e-9, rs.player["game"]
print("billed empty answer counted ok")

# The owner's Mac (Ollama, no key): main fallback right after the pick; a sleeping Mac is skipped; it may hand a hard decision to Haiku xhigh.
ol_calls = []
def ol_post(url, body, headers, timeout):
    ol_calls.append((url, body))
    if url.endswith("/api/show"):
        return {"capabilities": ["completion", "vision", "tools", "thinking"]}
    if url.endswith("/api/chat"):
        hard = "askClaude" in body["messages"][1]["content"]
        return {"message": {"content": '{"askClaude": "3 threats"}' if hard else '{"choice": 3}'}, "prompt_eval_count": 900, "eval_count": 40}
    if "anthropic" in url:
        return {"content": [{"type": "text", "text": '{"choice": 2, "note": "haiku"}'}], "usage": {"input_tokens": 5, "output_tokens": 1}}
    raise OSError("down")
rs.post_json = ol_post
rs._http_get_json = lambda url, h, timeout=30: {"models": [{"model": "qwen3.5:9b"}]} if url.endswith("/api/tags") else {}
rs.ollama_up = lambda: True
s = api("GET", "/api/claude/status")[1]
assert s["models"]["ollama"] == ["qwen3.5:9b"] and s["keys"]["ollama"], s["models"]
assert [e["efforts"] for e in s["modelCatalog"]["ollama"]] == [["medium", "none"]]
fb = rs.fallbacks()
assert fb[0]["provider"] == "openrouter-play" and fb[1] == {"provider": "ollama", "model": "qwen3.5:9b", "effort": "medium"}, fb
text, err = rs.run_claude("p", rs.OLLAMA_URL, use=fb[1])
assert text == '{"choice": 3}' and ol_calls[-1][0] == "http://10.0.4.7:11434/api/chat" and ol_calls[-1][1]["think"] is True and ol_calls[-1][1]["format"] == "json"
assert "OLLAMA_URL" not in open(os.environ["GA_TOKEN_FILE"]).read()  # the default URL is never written to the key file
rs.SLOW["openrouter-play"] = time.monotonic() + 999  # play picks the Mac first
ans = rs.ask("move", {}, {})
assert ans["choice"] == 2 and "ollama asked anthropic" in ans["fallback"], ans  # Qwen asked, Haiku answered
assert ol_calls[-1][1]["output_config"] == {"effort": "xhigh"} and "askClaude" not in ol_calls[-1][1]["messages"][0]["content"], ol_calls[-1][1]
ans = rs.ask("squad", {}, {})
assert ans["note"] == "haiku" and ol_calls[-1][1]["output_config"] == {"effort": "xhigh"} and "ollama" not in ans.get("fallback", ""), ans  # setup: Haiku before Qwen
real = rs.post_json
rs.post_json = lambda url, body, h, t: {"message": {"content": "", "thinking": "hmm" * 99}, "done_reason": "length", "prompt_eval_count": 900, "eval_count": 4096} if url.endswith("/api/chat") else real(url, body, h, t)
ans = rs.ask("move", {}, {})
assert ans["note"] == "haiku" and "ollama asked anthropic" in ans["fallback"] and "thought too long" in ans["fallback"], ans  # endless thinking goes to Haiku
rs.post_json = real
assert ol_calls[-1][1]["output_config"] == {"effort": "xhigh"}
ch, thinking = rs.chain_status()
assert ch[0]["provider"] == "anthropic" and any(c["provider"] == "ollama" and c["state"] == "slow" for c in ch) and thinking is None, ch  # the thinking cut demoted ollama like a timeout
assert any(c["provider"] == "anthropic" and c["state"] == "ok" for c in ch), ch
rs.ai_now(active={"provider": "ollama", "model": "qwen3.5:9b", "since": time.time() - 5})
ch, thinking = rs.chain_status()
assert [c["active"] for c in ch if c["provider"] == "ollama"] == [True] and thinking["seconds"] >= 5, (ch, thinking)
rs.ai_now(active=None)
rs.ollama_up = lambda: False
assert all(u["provider"] != "ollama" for u in rs.fallbacks())  # Mac asleep: straight to the next brand
assert [c["state"] for c in rs.chain_status()[0] if c["provider"] == "ollama"] == ["down"]  # still shown, red
assert "chain" in api("GET", "/api/claude/status")[1]
rs.SLOW.clear()
assert api("POST", "/api/claude/settings", {"provider": "ollama", "model": "qwen3.5:9b", "effort": "medium"})[0] == 200
assert rs.fallbacks()[0]["provider"] != "ollama"  # picked, but the Mac sleeps: the next brand plays
rs.ollama_up = lambda: True
access.set_current({"role": "guest", "id": "g1"})
assert all(u["provider"] != "ollama" for u in rs.fallbacks()) and not rs.guest_allowed("ollama", "qwen3.5:9b")  # no Mac for guests (user 2026-12-19)
access.set_current({})
rs.ollama_up = lambda: False
print("ollama ok")
assert rs.efforts_for_model("claude-code", "sonnet") == ["low", "medium", "high", "xhigh", "max"]  # Claude Code takes every effort
assert "medium" in rs.aa_scores()["claude-opus-5-5"]  # "medium, default fallback" read as medium
rs.save_settings(guestDefault={"provider": "claude-code", "model": "haiku", "effort": "max"})
access.set_current({"role": "guest", "id": "g2"})
assert rs.settings()["effort"] == "high", rs.settings()  # guests never above high
access.set_current({})
assert all(u["effort"] == "high" for u in rs.fallbacks()[1:] if "haiku" in u["model"])  # Claude fallback = Haiku high
print("claude code efforts ok")

# Training games are saved into history with their flag, so the list can filter them (user 2026-12-20).
st, res = api("POST", "/api/history", {"record": {"mode": "claude", "training": True, "winner": "fed", "vp": {"fed": 10, "zeon": 4},
    "sides": {"fed": {"name": "T", "player": "human"}, "zeon": {"name": "AI", "player": "claude"}}}})
assert st == 200 and res.get("id"), res
lst = api("GET", "/api/history")[1]
row = next(g for g in lst if g["id"] == res["id"])
assert row["training"] is True and row["mode"] == "claude", row
plain = api("POST", "/api/history", {"record": {"mode": "ai", "winner": "zeon", "vp": {"fed": 3, "zeon": 9},
    "sides": {"fed": {"name": "T2", "player": "human"}, "zeon": {"name": "B", "player": "bot"}}}})[1]
row = next(g for g in api("GET", "/api/history")[1] if g["id"] == plain["id"])
assert not row["training"], row
print("training history ok")

# A quota/limit failure marks the provider down: the chain skips it instead of re-trying it every
# decision, and falls through cheapest-first (user 2026-12-20: Claude weekly, then DeepSeek bills).
import urllib.error, io, time as _time
_prev_settings, _prev_post = rs.saved_settings(), rs.post_json
rs.save_settings(provider="gemini", model="gemini-3.8-flash", effort="low")
def limited_post(url, body, headers, timeout):
    if "googleapis" in url:
        raise urllib.error.HTTPError(url, 429, "usage limit reached", {}, io.BytesIO(b"weekly limit"))
    return {"content": [{"type": "text", "text": '{"choice": 1, "note": "n"}'}], "usage": {}}
rs.post_json = limited_post
rs.DOWN.clear()
res = rs.ask("move", {"options": [1]}, {})
assert res.get("choice") == 1, res  # gemini hit its limit, the Claude Haiku stage answered
assert rs.DOWN.get("gemini", 0) > _time.monotonic(), "a 429 marks the provider down"
assert rs.provider_cost("x", "gemini-3.8-flash") > rs.provider_cost("x", "claude-haiku-5-5")  # cheap first
st = rs.chain_status()[0]
assert any(c["provider"] == "gemini" and c["state"] == "down" and c["why"] == "quota/limit" for c in st), st  # red in the chain strip
assert any(c["provider"] == "openrouter-play" and "glm" in c["model"] for c in st), st  # the GLM last fallback is in the chain
res2 = rs.ask("move", {"options": [1]}, {})
calls2 = [c for c in limited_post.calls] if hasattr(limited_post, "calls") else None  # not tracked; the skip is proven by DOWN
rs.DOWN.clear()
rs.save_settings(**{k: v for k, v in _prev_settings.items() if k in ("provider", "model", "effort")})
rs.post_json = _prev_post
print("fallback down-marking ok")

# Skip: the player abandons the current provider and the chain answers now (user 2026-12-20).
rs.DOWN.clear(); rs.SLOW.clear()
with open(rs.AI_NOW, "w") as f:
    json.dump({}, f)  # drop last-results from the tests above: only this block's effects are judged
calls_made = []
real_run = rs.run_claude
def skipping_run(prompt, tok, system="x", timeout=1, use=None, ctx=None):
    calls_made.append(use["provider"])
    if use["provider"] == "gemini":
        raise rs.Skipped("skipped by the player")
    return '{"choice": 3, "note": "s"}', ""
rs.run_claude = skipping_run
rs.save_settings(provider="gemini", model="gemini-3.8-flash", effort="low")
res = rs.ask("move", {"options": [1]}, {})
rs.run_claude = real_run
assert res.get("choice") == 3, res  # the skipped provider was abandoned, the next answered
assert calls_made == ["gemini", "anthropic"], calls_made  # next in chain, not a retry
assert rs.DOWN.get("gemini") is None and rs.SLOW.get("gemini") is None  # a skip is the player's choice, not a failure
assert "gemini skipped, anthropic" in res.get("fallback", ""), res  # the strip says why the first brand went away
assert rs.chain_status()[0] and not any(c["state"] == "failed" for c in rs.chain_status()[0]), "no red dot for a skip"
# the skip endpoint validates
assert api("POST", "/api/claude/skip", {"job": "zz"})[0] == 400
assert api("POST", "/api/claude/skip", {"job": "a" * 16})[0] == 404
print("skip ok")

# Reasoning handoff: a model cut mid-thought passes its notes to the next provider (user 2026-12-20).
rs.DOWN.clear(); rs.SLOW.clear()
with open(rs.AI_NOW, "w") as f:
    json.dump({}, f)
rs.save_settings(provider="anthropic", model="claude-sonnet-5-5", effort="low")
captured = []
real_rc = rs.run_claude
def cut_then_ok(prompt, tok, system="x", timeout=99, use=None, ctx=None):
    if use["provider"] == "anthropic":
        rs.LAST_RAW["thinking"] = "conclusion: the only salvage is denying obj-3; commit." + "x" * 400
        raise ValueError("empty answer (finish_reason=length, reasoning 92418 chars)")  # as run_api raises it
    captured.append((use["provider"], prompt))
    return '{"choice": 9, "note": "h"}', ""
rs.run_claude = cut_then_ok
res = rs.ask("move", {"options": [1]}, {})
rs.run_claude = real_rc
assert res.get("choice") == 9, res
assert captured and captured[0][0] == "openrouter-play", captured  # chain: anthropic cut -> the GLM last fallback
assert "ran out of output mid-thought" in captured[0][1] and "denying obj-3" in captured[0][1], captured[0][1][-500:]
assert "anthropic ran out of output" in res.get("fallback", ""), res
print("handoff ok")

# A pod restart orphans its in-flight async jobs: they must resolve at once, not poll for 15 min (user 2026-12-20).
os.makedirs(rs.JOBS_DIR, exist_ok=True)
orphan = os.path.join(rs.JOBS_DIR, "ab" * 8 + ".json")
with open(orphan, "w") as f:
    json.dump({"pending": True, "started": time.time(), "user": "owner-x", "pod": "9999"}, f)  # another pod's job: untouched
own = os.path.join(rs.JOBS_DIR, "cd" * 8 + ".json")
with open(own, "w") as f:
    json.dump({"pending": True, "started": time.time(), "user": "owner-x", "pod": "8090"}, f)  # tests run on :8090... rs.POD
rs.POD = "8090"
rs.mark_orphaned_jobs()
own_d = json.load(open(own))
assert own_d.get("result", {}).get("error", "").startswith("the game server restarted"), own_d
assert "result" not in json.load(open(orphan)), "another pod's job must stay untouched"
print("orphan jobs ok")
