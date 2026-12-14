#!/usr/bin/env python3
"""LAN server for the game, a relay for remote-seat.js, and the Claude player.

Static files plus:
  POST /api/state         page -> server  {seq, yourTurn, kind, options, state}
  GET  /api/state         latest state; ?after=N&wait=S long-polls until a
                          state with seq > N and yourTurn arrives
  POST /api/action        player -> server  {seq, choice} or {seq, squad}
  GET  /api/action        page <- server (the pending action, or {})
  GET  /api/claude/status {hasToken, model, effort, last, error, game}
  POST /api/claude/settings {model, effort}: saved in ~/.config/ga-player.json
  POST /api/claude/token  {token}: checks it with `claude -p`, then saves it
The Claude player runs in a thread and answers whenever it is the remote
side's turn and a token is saved. The token is never sent back out.
Usage: python3 remote_server.py [port]   (binds 0.0.0.0, meant for a LAN)
Env: CLAUDE_MODEL (e.g. sonnet), CLAUDE_EFFORT (low/medium/high), CLAUDE_BIN.
"""
import json, os, re, subprocess, sys, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

CLAUDE = os.environ.get("CLAUDE_BIN") or os.path.expanduser("~/.local/bin/claude")
SETTINGS_FILE = os.path.expanduser("~/.config/ga-player.json")
MODELS, EFFORTS = ("sonnet", "opus", "haiku"), ("low", "medium", "high")


def settings():
    """Model/effort chosen in the app, else CLAUDE_MODEL / CLAUDE_EFFORT, else sonnet medium."""
    try:
        with open(SETTINGS_FILE) as f:
            saved = json.load(f)
    except (OSError, ValueError):
        saved = {}
    return {"model": saved.get("model") or os.environ.get("CLAUDE_MODEL") or "sonnet",
            "effort": saved.get("effort") or os.environ.get("CLAUDE_EFFORT") or "medium"}
TOKEN_FILE = os.path.expanduser(os.environ.get("GA_TOKEN_FILE", "~/.config/ga-player.env"))

lock = threading.Condition()
latest = {"seq": 0, "yourTurn": False}
action = {}
player = {"last": "", "error": "", "game": {}}
USAGE_LOG = os.path.expanduser("~/.config/ga-claude-usage.log")

PRIMER = """You are playing Gundam Assemble (hex-grid miniatures skirmish) live against a human, controlling one side through the game's UI.
Core rules: most VP after 2 Phases wins (tie: last player to act). Each Phase has a 10-space Timeline; units activate in Timeline order and every action moves the unit's token forward by its TL cost. An activation: optional free Advance (move up to 3 + Speed upgrades), then exactly one Primary Action: Attack (weapon TL), Dash (2 TL, 2 hexes), Energize (2 TL, +1 Energy) or Rescue (2 TL, adjacent own Garrison, +2 VP). Max one Tactics card per activation; each Command ability once.
VP: defeating an enemy unit = its VP; enemy Garrison = 2; Rescue = 2; Objectives score at the end of each Phase for whoever controls them (more allies than enemies on/adjacent captures). Upgrades (shield/speed/strength) are picked up by ending a move on their hex.
Attack: roll Strength d10, 4+ hits, 9-10 critical, 1 always misses; each hit = 1 damage minus active Shields. Non-adjacent targets need Line of Sight. Engaged units (adjacent enemy at same elevation) must include an engaged enemy as a target and have -1 movement. Defeated units go to Reserve with a +2 TL penalty.
Play as strongly as a skilled human: think about the Timeline order and the next one or two activations on both sides, trade efficiently, deny Objectives, protect damaged units, and time your Tactics. Do not try to compute long move trees; decide like an expert player at the table.
The UI offers numbered options (buttons, tactic cards, highlighted hexes). Pick ONE option; you will be asked again after each click. Typical flow: open your active unit's command menu, choose Move/Attack/etc., click a hex, confirm. "move hex q,r" options are reachable hexes; "target hex q,r" options are valid targets. Avoid Back/Cancel unless you mean to undo; avoid re-opening the same thing in a loop.
Reply with ONLY a JSON object: {"choice": <option number>, "note": "<one short line: your plan, kept for your next decision>"}"""

SQUAD = """You are about to play Gundam Assemble (hex-grid miniatures skirmish) against a human. Build your squad now.
Pick the strongest legal squad from the catalog, considering the opponent's units if they are known: synergy between units, damage output, durability vs VP given away, Timeline costs, and Tactics that combo with your units.
Reply with ONLY a JSON object: {"squad": {"name": "<team name, max 30 chars>", "units": ["<3 unit ids>"], "deck": ["<9 tactic ids>"]}, "note": "<one short line: your game plan>"}
If a lastSquadError is shown, fix that problem."""


def token():
    try:
        with open(TOKEN_FILE) as f:
            m = re.search(r"CLAUDE_CODE_OAUTH_TOKEN=(\S+)", f.read())
            return m and m.group(1)
    except OSError:
        return None


def run_claude(prompt, tok, system="You are a helpful assistant.", timeout=240):
    env = dict(os.environ, CLAUDE_CODE_OAUTH_TOKEN=tok)
    # A bare system prompt, no tools, MCP servers or skills: about 7k tokens a call instead of 25k.
    cmd = [CLAUDE, "-p", "--tools", "", "--system-prompt", system, "--strict-mcp-config", "--disable-slash-commands", "--output-format", "json"] + ["--model", settings()["model"], "--effort", settings()["effort"]]
    out = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=timeout, env=env, cwd=os.path.expanduser("~"))
    try:
        res = json.loads(out.stdout)
    except ValueError:
        return out.stdout, out.stderr
    count_usage(res.get("usage") or {})
    if res.get("modelUsage"):
        player["game"]["model"] = ", ".join(res["modelUsage"])
    return str(res.get("result") or ""), out.stderr


def count_usage(u):
    g = player["game"]
    g["calls"] = g.get("calls", 0) + 1
    for k, key in (("input", "input_tokens"), ("cacheWrite", "cache_creation_input_tokens"), ("cacheRead", "cache_read_input_tokens"), ("output", "output_tokens")):
        g[k] = g.get(k, 0) + int(u.get(key) or 0)
    g["total"] = g.get("input", 0) + g.get("cacheWrite", 0) + g.get("cacheRead", 0) + g.get("output", 0)


def new_game():
    """A squad request starts a game: log the last game's totals and reset."""
    if player["game"].get("calls"):
        with open(USAGE_LOG, "a") as f:
            f.write(json.dumps({"ended": time.strftime("%Y-%m-%d %H:%M"), **player["game"]}) + "\n")
    player["game"] = {"started": time.strftime("%Y-%m-%d %H:%M")}


def first_json(text):
    for m in re.finditer(r"\{", text):
        try:
            return json.JSONDecoder().raw_decode(text[m.start():])[0]
        except ValueError:
            continue
    return None


def player_loop():
    seq, note = -1, ""
    while True:
        with lock:
            while not (latest.get("yourTurn") and latest.get("seq", -1) != seq and not action):
                lock.wait(30)
            st = dict(latest)
        seq = st["seq"]
        tok = token()
        if not tok:
            player["error"] = "no Claude token saved"
            continue
        opts = st.get("options") or []
        if st.get("kind") != "squad" and len(opts) == 1:  # nothing to decide (Continue, Close...)
            set_action({"seq": seq, "choice": 0}); continue
        if st.get("kind") == "squad" and not st.get("state", {}).get("lastSquadError"):
            new_game()
        head = SQUAD if st.get("kind") == "squad" else PRIMER
        prompt = (f"Your notes from the last decision: {note or '(none)'}\n\n"
                  f"Current game state (JSON):\n{json.dumps(st.get('state'), ensure_ascii=False)}\n\nOptions:\n" + "\n".join(opts))
        try:
            out, err = run_claude(prompt, tok, head)
            ans = first_json(out) or {}
            note = str(ans.get("note", note))[:300]
            if st.get("kind") == "squad" and isinstance(ans.get("squad"), dict):
                act = {"seq": seq, "squad": ans["squad"]}
            else:
                choice = int(ans["choice"])
                if not 0 <= choice < len(opts):
                    raise ValueError(f"choice {choice} out of range")
                act = {"seq": seq, "choice": choice}
            player["error"] = ""
        except Exception as e:  # keep the game moving rather than stall
            player["error"] = f"{type(e).__name__}: {e}"[:300] + (" | " + (out + err)[-300:] if "out" in locals() else "")
            act = {"seq": seq, "choice": 0}
        player["last"] = f"{act} {note}"
        print(time.strftime("%H:%M:%S"), f"seq {seq}: {opts[act['choice']] if 'choice' in act and act['choice'] < len(opts) else act} | {note}", flush=True)
        set_action(act)


def set_action(act):
    global action
    with lock:
        if act["seq"] == latest.get("seq"):
            action = act


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        n = int(self.headers.get("content-length") or 0)
        if n > 2_000_000:
            raise ValueError("body too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        url = urlparse(self.path)
        q = parse_qs(url.query)
        if url.path == "/api/state":
            after = int(q.get("after", ["-1"])[0])
            deadline = time.time() + min(float(q.get("wait", ["0"])[0]), 120)
            with lock:
                while not (latest["seq"] > after and latest.get("yourTurn")) and time.time() < deadline:
                    lock.wait(deadline - time.time())
                return self.send_json(latest)
        if url.path == "/api/action":
            with lock:
                return self.send_json(action)
        if url.path == "/api/claude/status":
            return self.send_json({"hasToken": bool(token()), **settings(), **player})
        return super().do_GET()

    def do_POST(self):
        global latest, action
        path = urlparse(self.path).path
        try:
            data = self.read_json()
        except ValueError as e:
            return self.send_json({"error": str(e)}, 400)
        if path == "/api/claude/settings":
            if data.get("model") not in MODELS or data.get("effort") not in EFFORTS:
                return self.send_json({"error": "unknown model or effort"}, 400)
            os.makedirs(os.path.dirname(SETTINGS_FILE), exist_ok=True)
            with open(SETTINGS_FILE, "w") as f:
                json.dump({"model": data["model"], "effort": data["effort"]}, f)
            return self.send_json({"ok": True, **settings()})
        if path == "/api/claude/token":
            tok = str(data.get("token", "")).strip()
            if not re.fullmatch(r"[A-Za-z0-9_\-]{20,400}", tok):
                return self.send_json({"error": "That does not look like a Claude token."}, 400)
            try:
                out, err = run_claude("Reply with just: ok", tok, timeout=90)
            except (OSError, subprocess.TimeoutExpired) as e:
                return self.send_json({"error": f"Could not run Claude Code: {e}"}, 500)
            if "ok" not in out.lower():
                return self.send_json({"error": "Claude rejected this token: " + (out + err).strip()[-200:]}, 400)
            os.makedirs(os.path.dirname(TOKEN_FILE), exist_ok=True)
            fd = os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write(f"CLAUDE_CODE_OAUTH_TOKEN={tok}\n")
            return self.send_json({"ok": True})
        with lock:
            if path == "/api/state":
                latest = data
                action = {}
                lock.notify_all()
                return self.send_json({"ok": True})
            if path == "/api/action":
                if data.get("seq") != latest.get("seq") or not latest.get("yourTurn"):
                    return self.send_json({"error": "stale", "seq": latest.get("seq")}, 409)
                if "squad" in data and latest.get("kind") == "squad":
                    action = {"seq": data["seq"], "squad": data["squad"]}
                    return self.send_json({"ok": True})
                if not 0 <= int(data.get("choice", -1)) < len(latest.get("options") or []):
                    return self.send_json({"error": "bad choice"}, 400)
                action = {"seq": data["seq"], "choice": int(data["choice"])}
                return self.send_json({"ok": True})
        self.send_json({"error": "not found"}, 404)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
    if "--no-player" not in sys.argv:
        threading.Thread(target=player_loop, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
