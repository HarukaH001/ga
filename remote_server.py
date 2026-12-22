#!/usr/bin/env python3
"""LAN server for the game and the Claude opponent (VS CLAUDE).

Static files plus:
  POST /api/claude/ask      {kind: squad|move|action|response, payload, state}
                            -> Claude's JSON answer, or {error}; with async: true -> {job} at once (slow models may think up to ASYNC_BUDGET)
  POST /api/claude/job      {job} -> {pending: true, seconds} while it thinks, then the answer as above
  GET  /api/claude/status   {hasToken, keys: {provider: bool}, provider, model, effort, efforts, modelCatalog, last, error, game}
  POST /api/claude/settings {provider, model, effort?}: saved in ~/.config/ga-player.json (guest: {provider, model, effort?} from the allow list, per guest)
  POST /api/claude/guest    owner: {default: {provider, model, effort?}, allow: [[provider, model]]} = what guests may play against
  Model lists come from each provider's models endpoint + OpenRouter catalog (cached a day in ~/.config/ga-models.json), shown in /api/claude/status.
  GET  /api/claude/pubkey   {spki}: the Pi's RSA public key; the browser seals tokens/keys with it (E2EE through Cloudflare)
  POST /api/claude/token    {sealed | token, provider}: checks it, then saves it (600 env file); {provider, remove: true} deletes it.
  POST /api/logout          forgets this device's session and clears its cookie.
                            Plain `token` only off the tunnel (LAN http); via Cloudflare it must be `sealed`.
Providers: claude-code (`claude -p` with CLAUDE_CODE_OAUTH_TOKEN), anthropic, openai, gemini, deepinfra, tokenme (OpenAI-compatible gateway), openrouter-play (API keys, plain HTTPS), ollama (owner's Mac, OLLAMA_URL, no key; main fallback, may ask Claude Haiku xhigh) + openrouter (read-only catalog key).
  POST /api/claude/memory   {plan, note}: puts back the AI's carried plan and note (resumed game, training undo)
  POST /api/claude/newgame  resets Claude's per-game notes (a rematch skips the squad call)
  GET  /api/history[/<id>]  match history (SQLite, see match_history.py)
  POST /api/history         {record}: a finished game -> {id}
  POST /api/telemetry       {events}: UX telemetry batch
  GET  /api/sync?since=<rev> -> {rev, items}   POST /api/sync {items: {key: value|null}} -> {rev}: saved teams per account (sync.js)
The game engine plays the rules; the AI only answers decisions. Tokens/keys are never sent back out.
Friends only (access.py): without a session cookie a GET goes to /login (Google sign-in on), anything else is a bare 404; made from a one-use
invite link /i/<code> (owner: "Invite friend" on the title screen; first owner link: python3 access.py owner).
  GET  /login, POST /auth/google {credential, code?}: Google sign-in (GA_GOOGLE_CLIENT_ID), see access.py
  GET  /api/me  {name, role, google, googleClientId, locked?}   POST /api/access/device {id? (owner only)} -> 10-minute device link
  owner only: GET /api/access, POST /api/access/invite, POST /api/access/revoke {id}
Usage: python3 remote_server.py [port]   (binds 0.0.0.0, meant for a LAN)
Env: CLAUDE_MODEL (e.g. sonnet), CLAUDE_EFFORT (low/medium/high), CLAUDE_BIN.
Secrets: ~/.config/ga-player.env (GA_TOKEN_FILE), mode 600, lines CLAUDE_CODE_OAUTH_TOKEN= / ANTHROPIC_API_KEY= / OPENAI_API_KEY= / GEMINI_API_KEY= / DEEPINFRA_API_KEY= / TOKENME_API_KEY= / OPENROUTER_PLAY_API_KEY= / OPENROUTER_API_KEY=.
"""
import base64, json, os, re, signal, subprocess, sys, threading, time, traceback, urllib.parse, urllib.request, urllib.error
import match_history
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

CLAUDE = os.environ.get("CLAUDE_BIN") or os.path.expanduser("~/.local/bin/claude")
SETTINGS_FILE = os.path.expanduser("~/.config/ga-player.json")
MODELS, EFFORTS = ("sonnet", "opus", "haiku"), ("none", "minimal", "low", "medium", "high", "xhigh")
OPENROUTER_KEY_ENV = "OPENROUTER_API_KEY"
TOKENME_BASE = "https://api.tokenme.limited/api/v1"  # OpenAI-compatible; docs say "keep your OpenAI SDK code, change only base_url"
# Providers whose models always treat "low" as lowest effort and bypass the OpenRouter key prerequisite.
OPENROUTER_BYPASS_PROVIDERS = {"claude-code"}
PROVIDER_TO_OPENROUTER_PREFIX = {
    "anthropic": "anthropic/",
    "openai": "openai/",
    "gemini": "google/",
}
# provider -> (env var holding its secret, default model).
PROVIDERS = {
    "claude-code": ("CLAUDE_CODE_OAUTH_TOKEN", "sonnet"),
    "anthropic": ("ANTHROPIC_API_KEY", "claude-sonnet-5-5"),
    "openai": ("OPENAI_API_KEY", "gpt-6.2-sol"),
    "gemini": ("GEMINI_API_KEY", "gemini-3.8-flash"),
    "deepinfra": ("DEEPINFRA_API_KEY", "deepseek-ai/DeepSeek-V4-Pro"),
    "tokenme": ("TOKENME_API_KEY", "deepseek-ai/deepseek-v4.1-flash-1017"),  # OpenAI-compatible Thai gateway; a monthly quota, not per-token billing
    "openrouter-play": ("OPENROUTER_PLAY_API_KEY", "deepseek/deepseek-v4-pro"),  # its own key: the catalog key below stays read-only
    "ollama": ("OLLAMA_URL", "qwen3.5:9b"),  # the owner's Mac on the LAN, no key: its "secret" is the server URL (user 2026-12-19)
    "openrouter": (OPENROUTER_KEY_ENV, "openrouter/auto"),
}
API_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}")
# Below the minimum for this game (Gemini 3.5 Flash-Lite picked a DEMO squad and wasted AoE, 2026-12-16).
TOO_WEAK = re.compile(r"lite|nano", re.I)
import access, html
from urllib.parse import parse_qs


def saved_settings():
    try:
        with open(SETTINGS_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_settings(**changes):
    merged = {**saved_settings(), **changes}  # read before "w" truncates the file
    os.makedirs(os.path.dirname(SETTINGS_FILE), exist_ok=True)
    with open(SETTINGS_FILE, "w") as f:
        json.dump(merged, f)


def has_openrouter_key(keys=None):
    k = keys if keys is not None else secrets_file()
    return bool((k or {}).get(OPENROUTER_KEY_ENV))


def provider_bypasses_openrouter(provider):
    return provider in OPENROUTER_BYPASS_PROVIDERS


def is_provider_enabled(provider, keys=None):
    """A playable provider with its own key. The OpenRouter key only reads the model catalog; it never stands in for another key."""
    k = keys if keys is not None else secrets_file()
    return provider in PROVIDERS and provider != "openrouter" and bool((k or {}).get(PROVIDERS[provider][0]))


def _first_provider_with_token(keys=None):
    return next((p for p in PROVIDERS if is_provider_enabled(p, keys)), None)


def guest_default():
    """The owner's default AI for guests (Setting > Agent setup), else access.GUEST on Claude Code."""
    d = saved_settings().get("guestDefault")
    if isinstance(d, dict) and d.get("provider") in PROVIDERS and d.get("provider") not in ("openrouter", "ollama"):
        eff = d.get("effort")
        if provider_bypasses_openrouter(d["provider"]) and not eff:
            eff = "low"
        return {"provider": d["provider"], "model": d["model"], "effort": eff}
    return {"provider": "claude-code", **access.GUEST}  # Haiku medium (user's choice 2026-12-16)


def guest_allowed(provider, model):
    if provider == "ollama":  # the owner's Mac is not for guests for now (user 2026-12-19)
        return False
    d = guest_default()
    return (provider, model) == (d["provider"], d["model"]) or [provider, model] in saved_settings().get("guestAllow", [])




def settings():
    """Provider/model/effort chosen in the app, else CLAUDE_MODEL / CLAUDE_EFFORT, else Claude Code sonnet low.
    Guests: their PLAY pick if it is still on the owner's allow list, else the guest default."""
    keys = secrets_file()
    if access.current().get("role") == "guest":
        d, pick = guest_default(), match_history.pref_get(access.current().get("id"), "guestPick") or {}
        use = pick if guest_allowed(pick.get("provider"), pick.get("model")) else d
        chosen_effort = pick.get("effort") if pick.get("effort") is not None else d.get("effort")
        eff = resolve_effort_choice(use["provider"], use["model"], chosen_effort)
        if eff in ("xhigh", "max"):  # guests never above high (user 2026-12-19)
            eff = resolve_effort_choice(use["provider"], use["model"], "high")
        return {"provider": use["provider"], "model": use["model"], "effort": eff}
    saved = saved_settings()
    provider = saved.get("provider") if (saved.get("provider") in PROVIDERS and saved.get("provider") != "openrouter") else "claude-code"
    if not is_provider_enabled(provider, keys):
        fallback_p = _first_provider_with_token(keys)
        if fallback_p:
            provider = fallback_p
    model = saved.get("model") or (os.environ.get("CLAUDE_MODEL") if provider == "claude-code" else None) or PROVIDERS[provider][1]
    if TOO_WEAK.search(model):
        model = PROVIDERS[provider][1]
    raw_effort = saved.get("effort") if "effort" in saved else os.environ.get("CLAUDE_EFFORT")
    eff = resolve_effort_choice(provider, model, raw_effort)
    return {"provider": provider, "model": model, "effort": eff}


TOKEN_FILE = os.path.expanduser(os.environ.get("GA_TOKEN_FILE", "~/.config/ga-player.env"))

lock = threading.Lock()  # one Claude call at a time
player = {"last": "", "error": "", "game": {}, "note": "", "plan": ""}
# The AI's plan, notes and usage survive a deploy restart, so a game in progress keeps its AI memory.
AI_STATE = os.path.expanduser("~/.config/ga-ai-state.json")
try:
    with open(AI_STATE) as f:
        player.update(json.load(f))
except (OSError, ValueError):
    pass


def api_versions():
    """(current, deprecated) API versions, from api-version.js: one place shared by the page and the server."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "api-version.js")) as f:
        src = f.read()
    old = re.search(r"GA_API_DEPRECATED = \[([\d, ]*)\]", src)
    return int(re.search(r"GA_API_VERSION = (\d+)", src).group(1)), {int(x) for x in re.findall(r"\d+", old.group(1) if old else "")}


API_VERSION, API_DEPRECATED = api_versions()
api_seen = {}  # deprecated version -> last time a page used it: once it is old, remove that version (ROLLOUT.md)
last_api = [0.0]  # time of the last signed-in /api/ request: the deploy waits until nobody has played for a while
USAGE_LOG = os.path.expanduser("~/.config/ga-claude-usage.log")
DECISION_LOG = os.path.expanduser("~/.config/ga-claude-decisions.log")
ASK_BUDGET = 90  # seconds for one decision, all providers together (Cloudflare cuts at 100)
ASYNC_BUDGET = 900  # an async decision answers through polling; 15 min fits a 16k think on the Mac Ollama at ~21 tok/s (user 2026-12-20)
JOBS_DIR = os.path.expanduser("~/.config/ga-ai-jobs")  # shared by both pods, so a poll may reach either one


class Skipped(Exception):
    """The player pressed skip: abandon this provider's call and let the next one answer now."""


_skip_events = {}  # job id -> Event, for /api/claude/skip on the pod that runs the job
POD = sys.argv[1] if len(sys.argv) > 1 else "8090"  # this pod's port, stamped on its jobs


def mark_orphaned_jobs():
    """On startup: async decisions that died with the previous process stay "pending" in the shared
    jobs dir, and the player's page would poll them for the whole 15-min budget (user 2026-12-20:
    "it hangs"). Mark this pod's orphans as errored so the next poll resolves at once."""
    if not os.path.isdir(JOBS_DIR):
        return
    for f in os.listdir(JOBS_DIR):
        if not f.endswith(".json"):
            continue
        p = os.path.join(JOBS_DIR, f)
        try:
            with open(p) as fh:
                d = json.load(fh)
            if "result" in d or d.get("pod") != POD:
                continue
            d["result"] = {"error": "the game server restarted during this decision - the built-in bot plays it"}
            with open(p + ".tmp", "w") as fh:
                json.dump(d, fh)
            os.replace(p + ".tmp", p)
        except (OSError, ValueError):
            continue


def start_job(kind, payload, state):
    """Run ask() in a thread; its answer lands in JOBS_DIR/<id>.json. Non-daemon: a graceful stop waits for it."""
    os.makedirs(JOBS_DIR, exist_ok=True)
    for f in os.listdir(JOBS_DIR):  # answers are picked up within seconds; drop old ones
        if time.time() - os.path.getmtime(os.path.join(JOBS_DIR, f)) > 3600:
            os.remove(os.path.join(JOBS_DIR, f))
    job, user = os.urandom(8).hex(), access.current()
    path = os.path.join(JOBS_DIR, job + ".json")
    with open(path, "w") as f:
        json.dump({"pending": True, "started": time.time(), "user": user.get("id"), "pod": POD}, f)
    evt = threading.Event()
    _skip_events[job] = evt

    def run():
        access.set_current(user)  # fallbacks() and guest picks read the requester
        try:
            res = ask(kind, payload, state, ASYNC_BUDGET, skip=evt, job=job)
        except Exception as e:
            traceback.print_exc()
            res = {"error": f"server bug: {type(e).__name__}: {e}"[:300]}
        finally:
            _skip_events.pop(job, None)
        with open(path + ".tmp", "w") as f:
            json.dump({"result": res, "user": user.get("id")}, f)
        os.replace(path + ".tmp", path)
    threading.Thread(target=run).start()
    return job


def job_result(job):
    """{pending, seconds} | the answer | {error}. A job lost to a hard kill reports so instead of waiting forever."""
    try:
        with open(os.path.join(JOBS_DIR, job + ".json")) as f:
            d = json.load(f)
    except (OSError, ValueError):
        return {"error": "AI job not found (the game server restarted while it was thinking)"}
    if d.get("user") != access.current().get("id"):
        return {"error": "AI job not found"}
    if "result" in d:
        return d["result"]
    secs = time.time() - d.get("started", 0)
    return {"pending": True, "seconds": int(secs)} if secs < ASYNC_BUDGET + 60 else {"error": f"AI gave no answer in {ASYNC_BUDGET // 60} min"}
PLAYBOOK = os.path.expanduser("~/.config/ga-claude-playbook.md")  # strategy notes the AI rewrites after each finished game
PLAYBOOK_MAX = 6000  # characters: the notes go into every prompt

RULES = """You play Gundam Assemble (hex-grid miniatures skirmish) live against a human. The game engine runs the rules; you only make the decisions it asks for.
Rules: most VP after 2 Phases wins (tie: last player to act). Each Phase has a 10-space Timeline; units activate in Timeline order and actions move the unit's token forward by their TL cost. An activation: optional free Advance, then one Primary Action (Attack, Dash, Energize, Rescue). Max one Tactics card per activation; each Command ability once.
VP: defeating an enemy unit = its VP; enemy Garrison = 2; Rescue = 2; Objectives score at the end of each Phase for whoever controls them. Upgrades are picked up by ending a move on their hex.
Attack: Strength d10, 4+ hits, 9-10 critical, 1 misses; each hit = 1 damage minus active Shields. Defeated units go to Reserve with a +2 TL penalty.
Play as strongly as a skilled human, like a chess player who looks a few moves ahead but does not compute long trees. Before each answer, think through these short lines using decision.lookahead when it is given (what every unit can hit on its next activation, and how many activations each unit needs to reach each Objective):
1. Opponent's reply: from nextActivations, what will the next enemy units most likely do after your move? If you stand here, who do they hit instead, and then what?
2. Your follow-up: which of your units acts next, and can this activation set it up (buff, debuff, chip so the next unit finishes the kill, block a lane)? Sequence your units on the Timeline for combos.
3. Kill, chip or something else: a kill now is best. If you cannot kill, ask whether the target can escape or strike back before you finish it; if it can, a chip is often wasted TL. Leaving a damaged unit alive to finish later is fine; then spend the TL on an Objective, position or Energize instead.
4. Objectives: count activations, not hexes. If the enemy needs two activations to contest a flag and has only one left this phase, the flag is safe; if you can take or deny one before the Phase ends, that is usually worth more than a long expensive shot. Do not leave an open, reachable Objective unclaimed without a reason. Stand on one only if your HP survives the hits listed for the enemies that can reach it; dying there gives them the unit's VP and the flag.
5. Timeline is the main resource: every TL spent delays your next activation. A big TL long-range shot must kill, deny points, or be the only useful action.
5b. Garrison discipline (legal move, usually pointless): a lone enemy Garrison/RWS is worth only 2 VP. The legal attack options may include a TL4+ attack or a single-target AoE (TL3+) into it. You MAY take it, but even a 100% kill for 2 VP wastes TL4 and leaves you far down the Timeline for almost nothing. Take it only when the gameplan needs those Garrison defeats (e.g. Systematic Elimination held and fewer than 3 defeated), the kill creates another benefit besides VP (e.g. Mechazawa's Hacking System repairs an allied unit), or the 2 VP flips the final score in the last two rounds of Phase 2. An AoE that also hits an enemy Unit is fine. Otherwise choose a cheaper attack, an Objective/position move, or Energize.
6. Contact with a purpose: moving next to an enemy you cannot kill is good only when it does a job. Engagement (adjacent at the same elevation) forces that enemy to target you (it cannot shoot your wounded ally or a Garrison) and costs it 1 hex of movement; Slow, Disarm, Push/Pull and chip damage set up the next ally's kill; standing on a flag scores at Phase end. Contact with no job and no kill just feeds the enemy a counter-kill: read the hex's danger.
Keep a team GAME PLAN for the Phase and follow it unless the board changed; revise it when it did. Like a skilled player: (a) read each enemy: HP, how far it reaches (Advance+Dash), its key weapons and abilities, when it acts; (b) guess the opponent's goal for each part of the Phase (opening ticks 1-3, middle 4-7, end 8-10): which flags they want, which of your units they want to kill, and which of their units does each job; then pick your answer to each: BLOCK it (stand in the path, engage, hold the hex first), CUT it later (let them commit, then punish or retake on later ticks when they cannot answer), DIVERT them (threaten something they must answer elsewhere), or BAIT them (offer a target that pulls them where you want, into your counter-kill or away from the flag you need); humans, even experts, misjudge or miss things when they must re-plan under clock pressure outside the lines they know and practised, so when it is not worse in VP, prefer the line their own plan does not expect (a different flag, timing, target or approach) and make them think again; (c) set your goal: which flags you hold or deny at Phase end, which enemy you kill and when; (d) give each unit a role, e.g. one engages or Slows the enemy unit that would come to help, while another charges the isolated target, and a third takes the flag on the last ticks; keep your units apart only from enemy AoE that can really reach them; (e) sequence the roles on the Timeline.
Your hand is secret. Only cards you actually play are shown to the opponent.
Deck lists: both squads and both 9-card Tactics decks were revealed before play (tournament legality check); you remember them, hands are secret. opponentDeckList marks each enemy card PLAYED or not played, and opponentCardOdds gives the chance a not-played card is in their hand. The danger and kill-chance numbers count weapons only: assume the opponent may hold any not-played card and price that risk by its chance, like a skilled player (a damage reduction that saves their unit from your kill, a Strength or reroll response that makes their hit lethal, a free Move that reaches a flag or escapes). Plan lines that still work if they have it, or that bait it out.
Sides: "you", "team", "fed" and "zeon" in the game state are only the seat names of the two sides, NOT factions; your seat may be "zeon" while your units are Earth Federation. A unit's faction and pilot are its "traits".
Cards the engine offers you (tacticsUsableNow, a response window's cards) have already passed every printed condition (trait, named unit, range, timing): they are legal now. Do not re-check legality yourself; only judge whether playing it now is worth it.
Precomputed numbers (dossier, hex stakes, kill chances, objective reach) are authoritative: do not re-derive hex geometry, contest counts or timeline tie-breaks by hand - re-deriving is how answers run out of output budget mid-thought. When the VP gap makes a comeback implausible, do not spiral proving it: name the line that salvages the most VP (deny a flag, keep yours, take cheap VP) and commit to it. If your reasoning has run past a few hundred words, decide and answer."""


def _harness(name):
    """Rules digest, trade weights and the expert's game plan (repo files, read once): every prompt sees them."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name), encoding="utf-8") as f:
            return "\n\n" + f.read().strip()
    except OSError:
        return ""


RULES += _harness("ai-rules.md") + _harness("ai-gameplan.md")

PROMPTS = {
    "turn": RULES + _harness("server/internal/ai/steps/turn.md"),
    "choice": RULES + _harness("server/internal/ai/steps/choice.md"),
    "move": RULES + """
Step now: your active unit's WHOLE ACTIVATION, decided in this one answer: the Advance hex, then an optional Tactic and Command, then the Primary Action. You command the whole activation: the engine carries out your answer and does NOT ask again mid-activation. The only exception: if a roll or effect makes your planned Primary Action impossible (e.g. your own Tactic defeated the target you planned to shoot), one short "action" question finishes the activation. A miss or a wound is NOT a reason to re-ask: every attack below states its dice paths - what success gains and what failure costs - and you chose the plan knowing both.
First REVIEW your plan: compare "Your plan from earlier activations" with sinceYourLastActivation (the last events, both sides). One line: what went as planned, what went off, what that changes.
THE BOARD IS PRECOMPUTED - decide top-down from it. dossier.units lists EVERY unit on the board, both sides, in activation order (tl = its next activation tick), each with the legal actions the engine computed for it: reach (free Advance), dash, and its attacks - EVERY weapon-target pair from where it stands plus the best per target after its Advance, in the bot's own evaluation order (weapon w, Timeline tl, Strength s, target tgt at at, kill %, average damage dmg, hex from, gap: how many of YOUR activations pass before it acts again, sc: the bot's evaluation score, top: its single best). The enemy list uses only its printed weapons - its hidden hand never leaves the engine; what it COULD play is dossier.enemyCards: the unplayed cards of its open deck that a board unit could legally use, each with the chance p that it is still in the hidden hand. Price a likely enemy card by p, never as certain. Your own hand and usable commands are listed separately.
Attack lines carry their dice paths: "kill X% avg Y | if kill: ... | if fail: ...". Trust these numbers - do not re-derive odds. kill % is one input, not the goal: a 60% kill that gets your 5 VP unit counter-killed next tick can lose to a 30% chip that wins a flag. Weigh VP and Timeline.
Timeline gap (the sequencing resource): your own attack lines also show the gap they open - how many enemy activations pass before you act again, with the combined counter-kill % on you. A failed big shot hands the enemy that gap for free; a cheap TL2 chip that keeps your next turn close, or a kill you sequence for after your other units soften the target, is often the better line. The enemy's hits carry the same gap number counted against you: expect a skilled opponent to skip a big kill that would fail into your counter-play, and to punish YOUR long gaps - so when you do take a big shot, make sure it kills or denies enough to pay for the gap.
advanceHexes: one line per legal Advance hex - position, terrain, what it contests, engagement, the single worst enemy hit there, and one combined kill % when several enemies act before your next activation. attacksHere: your attacks from the current hex, best first in the bot's own evaluation. botSuggest is the deterministic bot's own whole-activation pick - a safe default; override it when your read of the opponent, the TL gaps or a sequencing idea says otherwise (seeing multi-activation plans is your job, not the bot's). attacksAfterMove: the best attack per target from the hex in "(from q,r)" - an attack id is only valid if you end your Advance on that exact hex; choose the hex first, then the attack from it. primary is one of: "A3" (the id alone) or the attack line you were shown (the engine reads its lead id or its "weapon -> target"), "dash q,r" (counted from your NEW hex; if that hex is out of reach the engine takes the reachable hex nearest to it, and a hex your own Advance already reaches is not a Dash at all - the engine advances there and Energizes, because the Dash would spend the Primary Action for nothing), "rescue" (adjacent allied Garrison after the move), "energize". If the Advance is the whole activation, answer "energize" - never "no action", which is not an action the engine can execute. Dash spends your Primary Action: take it only with a job - a kill you can only reach by dashing, escaping a kill you cannot survive, or claiming a flag before the enemy. Never dash with nothing planned after it; Energize or a cheap attack is usually better. tactic: an id from tacticsUsableNow or null; command: 1, 2 or null (checked after the move, before the Primary Action). freeMoves is REQUIRED when your tactic or command moves units: the end hex of EVERY unit it moves, from freeMoveHexes.
VARIABILITY (saves a prompt and the wait): plan your NEXT activation too - one plan, no branches. "next": {"unit": "<your unit id>", "move": [q,r] or null, "tactic": "<id>" or null, "command": 1 or 2 or null, "commandHex": [q,r] or null, "primary": "<attack id / attack <weapon> -> <unit id> / dash q,r / rescue / energize>", "freeMoves": {...} or null, "ifTarget": "killed" or "alive" or null, "note": "<one short line>"}. "expect": the enemy units you believe act before it - "<id>" when you do not care where it ends, {"id": "<id>", "to": [q,r]} when you do. "variability": "flex" (default: replay the plan unless a hard change happens) or "strict" (also re-ask when an expected enemy ends 2+ hexes off your guess). The engine replays "next" without asking unless: a new Phase, any unit defeated or deployed, the enemy played a Tactics card, an Objective or Garrison changed, a new status on "unit", an enemy you did not expect acted, your planned hex is unreachable, (strict) an expected enemy drifted, or 3 replays in a row. variabilityMissed (when given) says why your last plan did not hold: learn the human's habits from it. Give next null when your next activation depends on a die you cannot plan around.
Reply with ONLY JSON: {"review": "<1-2 lines>", "move": [q,r] or null, "tactic": "<id from tacticsUsableNow only; Response cards are NOT played here, they are offered at their trigger>" or null, "command": 1 or 2 or null, "commandHex": [q,r] or null, "primary": "<choice>", "freeMoves": {"<unit id>": [q,r] or null to stay} or null, "note": "<one short line>", "next": {...} or null, "expect": [...], "variability": "flex" or "strict" or null, "plan": "<3-5 short lines, the updated team game plan: Phase goal (flags held/denied at Phase end, kill target); opponent's likely goal and your answer (block, cut later, divert or bait); each unit's role and when it acts; fallback>"}""",
    "action": RULES + """
Step now: finish your active unit's activation with its PRIMARY ACTION. This question only appears when your planned Primary Action could not be executed (replanBecause says why - usually your own Tactic or Command defeated the planned target, the planned hex is out of reach, or the answer named no action this activation can do); check sinceYourLastActivation for what happened, then finish the activation. Optionally play one tactic from tacticsUsableNow and/or one command from commandsUsableNow first (only if it helps now; one Tactics card per activation - if you already played one, the engine ignores a second).
primary is one of: "A3" or the attack line as printed, "dash q,r" (a hex from dashHexes), "rescue" (if canRescue), "energize" (also when the Advance was the whole activation - never "no action"). Dash spends the Primary Action: take it only with a job - a kill, an escape you need, or a flag; otherwise Energize. attacks carry their dice paths ("kill X% avg Y | if kill: ... | if fail: ...") and their gap (enemy activations before you act again, with the combined counter-kill %): trust them, weigh VP, Timeline and the gap, not the percentage alone. dossier.units gives every unit's legal actions in activation order; objectives gives who reaches each flag and when.
Reply with ONLY JSON: {"tactic": "<id>" or null, "command": 1 or 2 or null, "commandHex": [q,r] or null, "primary": "<choice>", "freeMoves": {"<unit id>": [q,r] or null to stay} or null (REQUIRED when your tactic or command moves units, from freeMoveHexes), "note": "<one short line>", "plan": "<3-5 short lines, the updated team game plan: Phase goal, opponent's likely goal and your answer, each unit's role, fallback>"}""",
    "reposition": RULES + """
Step now: a FREE MOVE during your unit's activation (named in "move", e.g. a Dash granted by a weapon or card, or a Command move). Pick the hex where the unit ends: each hex is one line - position, terrain, what it contests, engagement, the worst enemy hit there (kill %), and a combined kill % when several enemies act before your next activation. Usually move out of reach of enemies you could not kill, or onto an Objective you can hold; a Dash that leads into an extra attack (e.g. Crimson Dash then Heat Hawk) needs an adjacent enemy at the end.
Reply with ONLY JSON: {"hex": [q, r] or null to stay where you are (only if stay is allowed), "note": "<one short line>"}""",
    "response": RULES + """
Step now: a RESPONSE window. You may play one of the listed cards or pass. A card costs you that card for the rest of the game and reveals it. ifYouPass (when given) shows your unit's HP after this hit if you pass, which enemies can hit it again before it acts (threatsHere, with kill chances at that HP), which enemies ban your Responses (enemiesThatBanYourResponses), and every unit's next activation.
Decide WHEN to play it, not only whether, like a skilled player:
- A damage reduction saves the same HP now or on a later hit, but the timing changes what the opponent does. Passing now keeps the card hidden: the opponent sees a unit it can finish and may commit its next unit, often with a big-TL attack, to the kill. Playing the card on that follow-up makes the kill fail; then your unit survives to strike back, or your allies gang up on the enemy that just spent its TL and acts late.
- Wait only if the likely follow-up attacker allows Responses. If the unit most likely to finish yours is in enemiesThatBanYourResponses (e.g. Unicorn's Newtype Destroyer), no card can be played on that hit: play it now, while it can still keep your unit out of that enemy's kill range.
- Playing it early is a real line too, not only a fallback: a unit left at high HP changes the opponent's choice. They may not send their finisher (e.g. Unicorn) at all, leaving you a 1-on-1 with the first attacker or time to bring an ally to gang up on it; or they still come but must spend a bigger, higher-TL attack to kill, pushing that unit far down the Timeline, and your other units punish it while it waits. Compare both lines (block now vs hide and block the follow-up) by what each makes the opponent do next and what you gain from it.
- Play it now too when the unit would be defeated by this hit, or when a later window may not come (an AoE, the last ticks of a Phase with a flag at stake).
- Do not play damage reduction when the unit is defeated anyway (effective damage still >= its HP after the card), or when no enemy can threaten it before it acts again and the saving is trivial.
- Strength, reroll or extra-attack cards on your own attack: play them when they turn the hit into a kill, decide a contest, or set up an ally's kill this round.
Reply with ONLY JSON: {"use": "<card id>" or null, "note": "<one short line>"}""",
    "challenge": RULES + """
Step now: CHALLENGE window, before the enemy's Attack Roll on your unit(s). Each option C0, C1... is one swap you may make: the named unit trades hexes with the defender and takes the attack instead. You may also pass. Options marked [plays your Interception card] spend that card (it is revealed and gone).
This often decides a unit's life: compare both lines in VP. If you pass, the defender takes the hit (its kill chance and the VP the enemy gains if it dies). If you swap, the Challenger takes it instead (its own kill chance and VP), and both units END on the other's hex: check which Objectives each then contests and the danger list at each new hex (who can hit them next, with kill chances). The swap is ALSO A FREE MOVE for both units, with no Timeline cost: a skilled player uses it to put a unit on high ground, behind cover from another enemy (no LoS), further away from danger, or right next to an enemy so it counter-attacks on its next activation without moving. AFTER THE SWAP shows each unit's new hex (elevation, terrain), its distance and LoS to every enemy, the attacks it could make from there with no move, and its danger there. Weigh that position gain together with the damage.
Swap when it saves more VP than it risks (e.g. a healthy, high-HP unit shields a wounded one that would die, or moves onto a flag you need); pass when the Challenger would be the one to die or ends in a worse spot for less gain. Shielding a Garrison costs your unit HP to save 2 VP: only worth it when the hit cannot hurt the Challenger much.
Reply with ONLY JSON: {"use": "C0" or another option id, or null to pass, "note": "<one short line>"}""",
    "review": """You coach an AI player of Gundam Assemble (hex-grid miniatures skirmish). After each game you update its STRATEGY NOTES: lessons it reads before every decision in later games, because it has no memory between games. It reads them as a guide, not as orders, and must read each new opponent first.
You get: the current notes, the result, the full game log of both sides, and the AI's own decisions with its reasons.
Find the lessons: (1) the AI's mistakes, each with the better play and the board signal that should have told it (e.g. "farmed a Garrison while the enemy took the 8 VP flag"); (2) what worked for the AI; (3) how the opponent played: squad, openings, positioning, Timeline use, Objective timing, Tactics timing, and what beat the AI. Opponents are skilled humans and may change squad and plan between games, so tie each opponent note to the squad or situation it came from ("vs Barbatos + Aerial on Sleeping Leviathan: ...") and never write it as "the opponent always ...". Training and guest games count exactly like ranked games. Some games are marked reconstructed or incomplete (rebuilt from logs after the history outage): learn from what the log visibly shows, do not invent missing events or treat an incomplete last score as final. When a preset squad/pool or one of its cards should change, write the concrete change in the notes (which preset, which unit/card to swap for what and why) so future squad selection can adapt it.
Write the updated notes in Markdown, at most 5000 characters, with sections: Meta and squads, Unit and card notes, Principles, Mistakes to avoid, Opponent tendencies (by squad/style). Keep lessons that still hold, merge duplicates, drop weak or one-off ones, and drop a note this game proved wrong; prefer concrete, reusable rules ("Barbatos: ...") over game narration. Reply with ONLY the notes.""",
    "pool": RULES + "\n\n" + """You are entering a Gundam Assemble Challenger Cup match against an expert human. Register your 4/12 pool: 4 units and 12 Tactics cards from the catalog. You may copy the opponent's units when you judge that stronger, but rarely: copying is not practice. yourRecentGames shows what you played and how it went, so vary it to learn the meta. Before the game you will secretly pick 3 units + 9 cards from this pool, after seeing the opponent's pool, so the pool should give strong, flexible 3/9 options for the given scenario (cover the roles, keep answers to likely opponents). Use the meta section of your strategy notes where it fits this opponent.
presetPools lists curated, legal 4/12 pools with synergy, simulated scores/records and their legal 3/9 picks. First REVIEW the closest preset pool against the opponent, scenario, your strategy notes and recent results. Prefer {"presetPool":"<id>"} unchanged, OR take that preset as a base and ADAPT it when your own judgment says a unit or card swap is better: reply {"presetPool":"<id>","pool":{...},"review":"<why>"}; keep the modified pool legal and replace any signature/trait card that needs a removed unit. Pick the pool whose options counter the opponent's likely squads and rotate archetypes (do not repeat your last pool; do not simply copy the opponent's units). Only build a fully custom pool when no preset fits; then copy legal ids from the catalog.
Mechanics, stated plainly: each side picks their OWN 3/9 from their OWN pool; you see the opponent's 4/12 pool but never their pick; the pools are only a menu - the game is played by the 3/9 squads. Use the meta section of your strategy notes where it fits this opponent.
If lastError is shown, fix that problem.
Reply with ONLY JSON: {"presetPool": "<id from presetPools>", "note": "<one short line: your plan>"} or {"presetPool": "<id>", "pool": {"name": "<team name, max 30 chars>", "units": ["<4 unit ids>"], "deck": ["<12 tactic ids: only the text before the colon of a catalog line>"]}, "review": "<what you changed and why>", "note": "<one short line: your plan>"} or {"pool": {"name": "<team name, max 30 chars>", "units": ["<4 unit ids>"], "deck": ["<12 tactic ids: only the text before the colon of a catalog line>"]}, "note": "<one short line: your plan>"}""",
    "pick": RULES + "\n\n" + """Challenger Cup secret pick for Gundam Assemble. From YOUR pool choose 3 units and 9 Tactics cards. Every card must be usable by the 3 units you pick: a signature card needs its exact unit, a trait card needs a picked unit with that trait. You know the scenario and the opponent's whole 4/12 pool (open information), but not their pick: choose the 3/9 that does best against the likely 3/9s they can make on this map.
presets lists the curated preset 3/9 squads that are legal from YOUR pool, with simulated scores/records and matchup data. First REVIEW the legal presets against the opponent's likely 3/9s, scenario, your strategy notes and recent results, then choose the one that best counters them while varying from your recent games. Prefer {"preset":"<id>"} unchanged, OR adapt it when you think a swap is better: {"preset":"<id>","squad":{...},"review":"<why>"}; the modified 3/9 must still be legal from YOUR pool (units and cards from yourPool, every card usable by the picked units). Only build a fully custom 3/9 if no preset is legal or clearly better.
yourPool and opponentPool give every unit's printed card and traits and every card's line "id: name [timing] needs ... - text". After choosing custom units, drop every card whose "needs" none of them meets.
The opponent also picks 3/9 from their own pool - both squads are built from their own pools; there is no shared draft.
If lastError is shown, fix that problem.
Reply with ONLY JSON: {"preset": "<id from presets>", "note": "<one short line: your game plan>"} or {"preset": "<id>", "squad": {"units": ["<3 unit ids>"], "deck": ["<9 tactic ids: only the text before the colon of a yourPool.deck line>"]}, "review": "<what you changed and why>", "note": "<one short line: your game plan>"} or {"squad": {"units": ["<3 unit ids>"], "deck": ["<9 tactic ids: only the text before the colon of a yourPool.deck line>"]}, "note": "<one short line: your game plan>"}""",
    "squad": RULES + "\n\n" + """You are about to play Gundam Assemble (hex-grid miniatures skirmish) against a human. Build your squad now.
Pick the strongest legal squad from the catalog, considering the opponent's units if they are known: synergy between units, damage output, durability vs VP given away, Timeline costs, and Tactics that combo with your units.
presets lists curated, legal preset squads with synergy and simulated matchup scores: score, record (wins/losses against the other presets, beats/losesTo), vsHistory (win rate against saved opponent archetypes, strongAgainst/weakAgainst) and, when the opponent squad is known, vsOpponent and counters. First REVIEW the presets against the opponent, scenario, your strategy notes and recent results. Prefer {"preset":"<id>"} unchanged, OR take a preset as a base and ADAPT it when your own judgment says a unit, card or deck change is better: {"preset":"<id>","squad":{"name":"...","units":[...],"deck":[...]},"review":"<what you changed and why>"}. Keep every modified squad legal (3 units, 9 different cards, every card legal for the picked units; swap any signature/trait card whose unit you removed). Choose the preset/base that counters the known opponent (highest vsOpponent/recommended, use counters); when the opponent is unknown or not in history choose a strong preset you have NOT used in recent games, then feel free to refine it to what you think is best. Rotate: never repeat the same preset twice in a row and try a different preset archetype at least every third game. Do not simply copy the opponent's squad. Build a fully custom squad only when no preset fits the scenario or you have a clearly better synergistic idea.
Explore the meta: do not repeat your last squad. yourRecentGames lists your recent squads and results; keep what won and vary what lost.
Reply with ONLY a JSON object: {"preset": "<id from presets>", "note": "<one short line: your game plan>"} or {"preset": "<id>", "squad": {"name": "<team name, max 30 chars>", "units": ["<3 unit ids>"], "deck": ["<9 tactic ids>"]}, "review": "<what you changed and why>", "note": "<one short line: your game plan>"} or {"squad": {"name": "<team name, max 30 chars>", "units": ["<3 unit ids>"], "deck": ["<9 tactic ids>"]}, "note": "<one short line: your game plan>"}
If a lastSquadError is shown, fix that problem.""",
}


def _secrets_raw():
    try:
        with open(TOKEN_FILE) as f:
            return dict(m.groups() for m in re.finditer(r"^([A-Z_]+)=(\S+)$", f.read(), re.M))
    except OSError:
        return {}


OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://10.0.4.7:11434")  # fixed LAN IP of the owner's Mac
OLLAMA_CTX = int(os.environ.get("OLLAMA_CTX", "40960"))  # the context the Mac's Ollama is set to; it cuts longer prompts silently
OLLAMA_MAX_OUT = int(os.environ.get("OLLAMA_MAX_OUT", "16384"))  # thinking + answer; 8k cut the Mac mid-thought while the same model on OpenRouter answered in 10-20k (user 2026-12-20). ~13 min at ~21 tok/s


def secrets_file():
    return {"OLLAMA_URL": OLLAMA_URL, **_secrets_raw()}


_ollama_seen = [0.0, False]


def ollama_up():
    """Is the Mac's Ollama answering? Checked at most every 30 s with a 2 s timeout, so a sleeping Mac costs no decision time."""
    if time.monotonic() - _ollama_seen[0] > 30:
        try:
            _http_get_json(secrets_file()["OLLAMA_URL"].rstrip("/") + "/api/version", {}, timeout=2)
            _ollama_seen[1] = True
        except (OSError, ValueError):
            _ollama_seen[1] = False
        _ollama_seen[0] = time.monotonic()
    return _ollama_seen[1]


def fetch_ollama_catalog(url):
    """Models pulled on the Mac: free, efforts = think on (medium) / off (none) when the model can think."""
    out = []
    for m in _http_get_json(url.rstrip("/") + "/api/tags", {}, timeout=5).get("models", []):
        mid = m.get("model") or m.get("name")
        try:
            caps = post_json(url.rstrip("/") + "/api/show", {"model": mid}, {}, 5).get("capabilities") or []
        except (OSError, ValueError):
            caps = []
        if caps and "completion" not in caps:
            continue  # embedding models
        out.append({"id": mid, "efforts": ["medium", "none"] if "thinking" in caps else [], "weightedCost": 0, "price": [0, 0, 0]})
    return out


MODELS_FILE = os.path.expanduser("~/.config/ga-models.json")
CHEAP = re.compile(r"nano|lite|mini|haiku|flash|small", re.I)  # cheapest tiers first, fallback heuristic


def _http_get_json(url, headers, timeout=30):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
        return json.load(r)


# DeepInfra chat models too specialised to play (code, guard, experimental, dated snapshots). Small sizes stay (user wanted Qwen4-35B-A3B).
DEEPINFRA_SKIP = re.compile(r"lite|nano|guard|code|coder|exp|vision|gemma|-\d{4}$", re.I)


def newest_per_family(entries):
    """Catalog entries -> the newest of each family (zai-org/GLM-5.2 and -5.3 are one family), cheapest first.
    Sizes (-35B, -A3B) name the family, so Qwen4-35B-A3B and Qwen3.5-397B-A17B both stay."""
    best = {}
    for e in entries:
        parts = re.split(r"(-a?\d+b)(?=-|$)", e["id"], flags=re.I)  # odd parts: size tokens, kept as they are
        fam = "".join(x if i % 2 else re.sub(r"\d+(?:[.-]\d+)*", "#", x) for i, x in enumerate(parts))
        ver = tuple(int(n) for x in parts[::2] for n in re.findall(r"\d+", x))
        if fam not in best or ver > best[fam][0]:
            best[fam] = (ver, e)
    return sorted((e for _, e in best.values()), key=lambda e: (e["weightedCost"], e["id"]))


# shortcut: OpenRouter has 300+ models; only these brands' thinking models are offered for play. Add a brand here when wanted.
OPENROUTER_PLAY_BRANDS = re.compile(r"^(anthropic|openai|google|deepseek|qwen|z-ai|moonshotai|x-ai|mistralai|minimax|xiaomi)/")
OPENROUTER_PLAY_SKIP = re.compile(r"preview|image|search|research|omni|mini|flashx|legal|customtools|multi-agent|cyber|-\d{8}|-\d{2}-\d{2}$|:", re.I)


def openrouter_play_catalog(or_entries):
    """OpenRouter catalog -> models it may PLAY on: big-brand thinking chat models, newest of each family, no "none" effort."""
    return newest_per_family([{**e, "efforts": [x for x in e["efforts"] if x != "none"]} for e in or_entries
                              if e["efforts"] and OPENROUTER_PLAY_BRANDS.search(e["id"]) and not (OPENROUTER_PLAY_SKIP.search(e["id"]) or DEEPINFRA_SKIP.search(e["id"]))])


def fetch_deepinfra_catalog(key):
    """DeepInfra's thinking chat models [{id, efforts, weightedCost, price}], cheapest first, newest of each family.
    Its models endpoint carries tags and USD per million tokens; a wrong key gets HTTP 401."""
    out = []
    for m in _http_get_json("https://api.deepinfra.com/v1/openai/models", {"Authorization": "Bearer " + key}).get("data", []):
        md = m.get("metadata") or {}
        tags, pr, mid = md.get("tags") or [], md.get("pricing") or {}, str(m.get("id") or "")
        if "chat" not in tags or "reasoning" not in tags or DEEPINFRA_SKIP.search(mid) or not pr.get("output_tokens"):
            continue
        out.append({"id": mid, "efforts": list(DEFAULT_EFFORTS) if "reasoning_effort" in tags else [],
                    "weightedCost": (pr.get("input_tokens", 0) + 3 * pr["output_tokens"]) / 1e6,
                    "price": [pr.get("input_tokens", 0), pr["output_tokens"], pr.get("cache_read_tokens", pr.get("input_tokens", 0))]})
    return newest_per_family(out)


def fetch_models(provider, key):
    """The provider's current model ids, from its own models endpoint (needs the key; also proves the key works)."""
    if provider == "deepinfra":
        return [e["id"] for e in fetch_deepinfra_catalog(key)]
    if provider == "tokenme":
        # OpenAI-compatible gateway: GET /models lists the ids this key may use (same shape as OpenAI's).
        data = _http_get_json(TOKENME_BASE + "/models", {"Authorization": "Bearer " + key}).get("data", [])
        return sorted({str(m["id"]) for m in data if m.get("id")})
    if provider == "openrouter-play":
        return [e["id"] for e in openrouter_play_catalog(fetch_openrouter_catalog(key))]
    if provider == "claude-code":
        return ["haiku", "sonnet", "opus"]  # CLI aliases always point at the latest of each
    if provider == "openrouter":
        qs = urllib.parse.urlencode({
            "sort": "pricing-low-to-high",
            "min_price": "0.000001",
            "endpoints": "/api/v1/chat/completions",
        })
        data = _http_get_json(f"https://openrouter.ai/api/v1/models?{qs}", {"Authorization": "Bearer " + key})
        return [m["id"] for m in data.get("data", []) if m.get("id") and not str(m["id"]).startswith("~")]
    if provider == "anthropic":
        ids = [m["id"] for m in _http_get_json("https://api.anthropic.com/v1/models?limit=1000", {"x-api-key": key, "anthropic-version": "2023-06-01"}).get("data", [])]
    elif provider == "openai":
        ids = [m["id"] for m in _http_get_json("https://api.openai.com/v1/models", {"authorization": "Bearer " + key}).get("data", [])
               if m["id"].startswith("gpt-") and not re.search(r"audio|realtime|tts|image|transcribe|search|embed|instruct", m["id"])]
    else:
        ids = [m["name"].split("/", 1)[1] for m in _http_get_json("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {"x-goog-api-key": key}).get("models", [])
               if m["name"].startswith("models/gemini-") and "generateContent" in m.get("supportedGenerationMethods", [])]
    return sorted(set(ids))


EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
# What each provider's own API accepts (OpenRouter lists its gateway values; Gemini's thinkingLevel has no none/xhigh).
NATIVE_EFFORTS = {"anthropic": {"low", "medium", "high", "xhigh", "max"}, "openai": {"none", "minimal", "low", "medium", "high", "xhigh"},
                  "gemini": {"minimal", "low", "medium", "high"}}
DEFAULT_EFFORTS = ["low", "medium", "high"]  # no OpenRouter key / model not in its catalog: what this game always sent
CLAUDE_CODE_EFFORTS = ["low", "medium", "high", "xhigh", "max"]  # `claude --effort` takes all five (the fallback already used max)


def or_efforts(m):
    """Effort levels of one OpenRouter /models entry, lowest first. No `reasoning` = not a thinking model = no effort."""
    r = m.get("reasoning")
    if not isinstance(r, dict):
        return []
    sup = r.get("supported_efforts")
    levels = set(EFFORT_ORDER[:6]) if sup is None else set(sup or [])
    if r.get("mandatory"):
        levels.discard("none")
    return [e for e in EFFORT_ORDER if e in levels]


def fetch_openrouter_catalog(or_key):
    """OpenRouter's model list (read-only key): [{id, efforts, weightedCost}], cheapest first."""
    params = {"sort": "pricing-low-to-high", "endpoints": "/api/v1/chat/completions"}
    raw = _http_get_json("https://openrouter.ai/api/v1/models?" + urllib.parse.urlencode(params), {"Authorization": "Bearer " + or_key}).get("data", [])
    entries = []
    for m in raw:
        mid, pr = str(m.get("id") or ""), m.get("pricing") or {}
        try:
            p_in, p_out = float(pr.get("prompt", -1)), float(pr.get("completion", -1))
        except (TypeError, ValueError):
            continue
        if mid and not mid.startswith("~") and p_in > 0 and p_out > 0:
            entries.append({"id": mid, "efforts": or_efforts(m), "weightedCost": p_in + 3 * p_out, "price": [p_in * 1e6, p_out * 1e6, p_in * 1e6]})
    return sorted(entries, key=lambda x: (x["weightedCost"], x["id"]))


def _norm_id(mid):
    """anthropic/claude-sonnet-5.5 and claude-sonnet-5-5 -> claude-sonnet-5-5 (OpenRouter ids use dots, some APIs dashes)."""
    return mid.split("/", 1)[-1].lower().replace(".", "-")


def native_catalog(provider, ids, or_entries):
    """The provider's own model ids (what its API takes), each with efforts and price from the matching OpenRouter entry."""
    prefix = PROVIDER_TO_OPENROUTER_PREFIX.get(provider, provider + "/")
    by_norm = {_norm_id(e["id"]): e for e in or_entries if e["id"].startswith(prefix)}
    out = []
    for mid in ids:
        e = by_norm.get(_norm_id(mid))
        if e is None:
            out.append({"id": mid, "efforts": list(CLAUDE_CODE_EFFORTS if provider == "claude-code" else DEFAULT_EFFORTS), "weightedCost": None})
        else:
            out.append({"id": mid, "efforts": [x for x in e["efforts"] if x in NATIVE_EFFORTS.get(provider, set(EFFORT_ORDER))],
                        "weightedCost": e["weightedCost"], "price": e.get("price")})
    return out


# Specialised models that can't play this game (speech, images, video, embeddings, search, code-only, open small models).
SPECIAL = re.compile(r"(^|[-.])(tts|audio|native|realtime|transcribe|image|imagen|veo|lyria|embed\w*|search|instruct|robotics|"
                     r"computer|live|aqa|learnlm|gemma|codex|deep|research|moderation|dall|whisper|sora)([-.]|$)", re.I)


def latest_only(ids):
    """Newest chat model of each family (specialised SPECIAL models dropped); families a whole major version or more behind the provider's newest are dropped,
    and so are dated snapshots, previews and -latest aliases. claude-3-5-haiku-20241022 -> family claude-haiku, version (3, 5)."""
    fams = {}
    for i in ids:
        parts = re.split(r"[-.]", i)
        if re.search(r"preview|exp|latest|\d{8}|\d{4}-\d{2}-\d{2}", i) or SPECIAL.search(i):
            continue
        ver = tuple(int(p) for p in parts if p.isdigit() and len(p) <= 2)
        fam = "-".join(p for p in parts if not p.isdigit())
        if fam not in fams or ver > fams[fam][0]:
            fams[fam] = (ver, i)
    if not fams:
        return sorted(i for i in ids if not SPECIAL.search(i))
    top = max(v for v, _ in fams.values())
    num = lambda v: (v[0] if v else 0) + (v[1] / 10 if len(v) > 1 else 0)
    return sorted(i for v, i in fams.values() if num(v) > num(top) - 1)


def cheapest_rank(m):
    tiers = CHEAP.pattern.split("|")
    return (min([tiers.index(t.lower()) for t in CHEAP.findall(m)] or [99]), m)


def cheapest(models):
    """Lowest tier by name (nano < lite < mini < haiku < flash < small), else the first id."""
    return min(models, key=cheapest_rank)


def cheapest_with_effort(entries):
    """Catalog entries [{id, efforts, weightedCost}] -> the cheapest {id, effort (its lowest), efforts}."""
    if not entries:
        return None
    best = min(entries, key=lambda x: (x["weightedCost"] if x.get("weightedCost") is not None else float("inf"), x["id"]))
    efforts = list(best.get("efforts") or [])
    return {"id": best["id"], "effort": efforts[0] if efforts else None, "efforts": efforts, "weightedCost": best.get("weightedCost")}


def model_lists(refresh=False):
    """{provider: [model ids]} for every provider with its own saved key (newest of each family), cached a day in MODELS_FILE.
    With an OpenRouter key its catalog adds each model's real effort levels and price (model_lists._last_catalog)."""
    try:
        with open(MODELS_FILE) as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}
    keys, out, catalog, changed = secrets_file(), {}, {}, False
    for p, (env, _) in PROVIDERS.items():
        if not keys.get(env):
            continue
        hit = cache.get(p) or {}
        if p == "ollama":  # the Mac's own list: re-read every 5 min while it is awake, kept while it sleeps
            if (refresh or time.time() - hit.get("at", 0) > 300) and ollama_up():
                try:
                    cache[p], changed = {"catalog": fetch_ollama_catalog(keys[env]), "at": time.time(), "v": 4}, True
                except (OSError, ValueError):
                    pass
            catalog[p] = (cache.get(p) or {}).get("catalog") or []
            out[p] = [e["id"] for e in catalog[p]]
            continue
        stale = refresh or hit.get("v") != 4 or time.time() - hit.get("at", 0) > 86400 or not hit.get("catalog" if p in ("openrouter", "deepinfra", "openrouter-play") else "models")  # v4: OpenRouter prices; v3: size-aware families (v2: efforts from reasoning.supported_efforts)
        if stale:
            try:
                hit = ({"catalog": fetch_openrouter_catalog(keys[env])} if p == "openrouter" else
                       {"catalog": fetch_deepinfra_catalog(keys[env])} if p == "deepinfra" else
                       {"catalog": openrouter_play_catalog(fetch_openrouter_catalog(keys[env]))} if p == "openrouter-play" else
                       {"models": fetch_models(p, keys[env])})
            except (OSError, ValueError, KeyError):
                pass  # keep the old list and retry tomorrow, not on every status poll
            cache[p], changed = {**hit, "at": time.time(), "v": 4}, True
        if p in ("deepinfra", "openrouter-play"):  # their own catalogs already have efforts and prices
            catalog[p] = hit.get("catalog") or []
            out[p] = [e["id"] for e in catalog[p]]
        elif p == "tokenme":  # an aggregator: brands' versions are not comparable, so keep every chat id
            out[p] = sorted({i for i in hit.get("models") or [] if not SPECIAL.search(i)})
        elif p != "openrouter":
            out[p] = latest_only(hit.get("models") or [])
    or_entries = (cache.get("openrouter") or {}).get("catalog") or [] if keys.get(OPENROUTER_KEY_ENV) else []
    for p, ids in out.items():
        if p not in ("deepinfra", "openrouter-play", "ollama"):
            catalog[p] = native_catalog(p, ids, [] if p == "claude-code" else or_entries)
    if changed:
        os.makedirs(os.path.dirname(MODELS_FILE), exist_ok=True)
        with open(MODELS_FILE, "w") as f:
            json.dump(cache, f)
    tokens, aa = game_tokens(), aa_scores()
    for p in catalog:  # score, speed and est. price per game for the PLAY note
        catalog[p] = [{**e, "aa": aa.get(aa_slug(p, e["id"], aa)), "gameCost": None if p in ("claude-code", "tokenme") else game_cost(e, tokens)} for e in catalog[p]]
    all_out = {p: [e["id"] for e in (catalog.get(p) or [])] for p in out}
    for p in out:  # user rule 2026-12-18: $5 must buy at least 10 games, so pricier models aren't offered; flat subscriptions are exempt
        if p not in ("claude-code", "tokenme"):  # the catalog keeps them, for prices and efforts of a model already picked
            out[p] = [e["id"] for e in catalog[p] if (e["gameCost"] or 0) <= MAX_GAME_USD]
    model_lists._last_catalog = catalog
    model_lists._all_models = all_out
    return out


def all_model_lists():
    """Uncapped model lists for the owner's final-fallback picker (same providers/keys as model_lists)."""
    if not hasattr(model_lists, "_all_models"):
        model_lists()
    return getattr(model_lists, "_all_models", {})


GAME_TOKENS_M = (.6, .4)  # fallback until match history has 3 AI games with usage: millions of (input, output) tokens per game
MAX_GAME_USD = .50


def game_tokens():
    """Typical (input, output) millions of tokens per game, measured from match history."""
    try:
        return match_history.typical_game_tokens() or GAME_TOKENS_M
    except Exception:
        return GAME_TOKENS_M


def game_cost(entry, tokens=GAME_TOKENS_M):
    """Estimated USD of one whole game on this catalog entry; None when its price is unknown (kept, can't judge)."""
    price = entry.get("price")
    if not price:
        price = next(([pin, pout] for pat, pin, pout in PRICES if re.search(pat, entry["id"], re.I)), None)
    return price and round(price[0] * tokens[0] + price[1] * tokens[1], 3)


AA_FILE = os.path.expanduser("~/.config/ga-aa.json")
AA_DEFAULTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "aa-defaults.json")  # user 2026-12-19: known mappings ship as the default


def aa_defaults():
    try:
        with open(AA_DEFAULTS) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def fetch_aa():
    """Artificial Analysis leaderboard -> {slug: {effort: [intelligence index, output tokens/s]}}.
    shortcut: reads the data its public page embeds (its API needs a sign-up key); if the page changes this returns {} and notes show no score."""
    req = urllib.request.Request("https://artificialanalysis.ai/leaderboards/models?deprecation=all", headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        page = r.read().decode("utf-8", "replace").replace('\\"', '"')
    out, dec = {}, json.JSONDecoder()
    for m in re.finditer(r'\{"id":"[0-9a-f-]{36}","release":\{"slug":"', page):
        try:
            o = dec.raw_decode(page, m.start())[0]
        except ValueError:
            continue
        ii, tps = o.get("intelligenceIndex"), o.get("outputSpeed")
        if ii is None and tps is None:
            continue
        effort = (o.get("suffix") or "default").lower()
        out.setdefault(o["release"]["slug"], {})[effort] = [ii if ii is None else round(ii, 1), tps if tps is None else round(tps)]
    return out


def aa_scores():
    """fetch_aa(), cached a day in AA_FILE; a failed fetch keeps the old data and waits a day too."""
    try:
        with open(AA_FILE) as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}
    if time.time() - cache.get("at", 0) > (86400 if cache.get("models") else 3600):  # nothing yet: retry hourly, not daily
        try:
            cache["models"] = fetch_aa() or cache.get("models") or {}
            cache.pop("error", None)
        except (OSError, ValueError) as e:
            cache["error"] = str(e)[:200]
        cache["at"] = time.time()
        try:
            os.makedirs(os.path.dirname(AA_FILE), exist_ok=True)
            with open(AA_FILE, "w") as f:
                json.dump(cache, f)
        except OSError:
            pass
    models = {**(aa_defaults().get("models") or {}), **(cache.get("models") or {})}  # a fresh fetch wins per model
    # AA labels some efforts "medium, default fallback": keep the effort word, or the PLAY note never matches the chosen effort
    return {m: {k.split(",")[0].strip(): v for k, v in e.items()} for m, e in models.items()}


def aa_slug(provider, mid, aa):
    """Our model id -> Artificial Analysis slug: qwen/qwen4-35b-a3b -> qwen4-35b-a3b, claude-haiku-5.5 -> claude-haiku-5-5;
    Claude Code's aliases (haiku/sonnet/opus) -> the newest claude-<alias>-N-N it lists."""
    s = mid.split("/")[-1].lower().replace(".", "-")
    s = (aa_defaults().get("alias") or {}).get(s, s)
    if provider == "claude-code":
        cands = [k for k in aa if re.fullmatch(rf"claude-{re.escape(s)}-\d+(-\d+)?", k)]
        return max(cands, key=lambda k: [int(x) for x in re.findall(r"\d+", k)], default=None)
    if s in aa:
        return s
    loose = lambda k: re.sub(r"-(0|next|preview)(?=-|$)", "", k)  # mistral-5-0-flash ~ mistral-5-flash, qwen3-8-flash-next ~ qwen3-8-flash
    return next((k for k in aa if loose(k) == loose(s)), None)


def current_model_catalog():
    if not hasattr(model_lists, "_last_catalog"):
        model_lists()
    return getattr(model_lists, "_last_catalog", {})


def catalog_entry(provider, model):
    cat = current_model_catalog().get(provider) or []
    for item in cat:
        if item.get("id") == model:
            return item
    return None


def efforts_for_model(provider, model):
    if provider_bypasses_openrouter(provider):
        return list(CLAUDE_CODE_EFFORTS)
    entry = catalog_entry(provider, model)
    return list(entry.get("efforts") or []) if entry is not None else list(DEFAULT_EFFORTS)


def resolve_effort_choice(provider, model, requested_effort):
    efforts = efforts_for_model(provider, model)
    if provider_bypasses_openrouter(provider):
        if requested_effort in efforts:
            return requested_effort
        return "low"
    if not efforts:
        return None
    if requested_effort in efforts:
        return requested_effort
    return efforts[0]


def token(provider=None):
    """The saved token/key of a provider (default: the one in use)."""
    return secrets_file().get(PROVIDERS[provider or settings()["provider"]][0])


def save_token(provider, tok):
    """Save (or with tok=None remove) a provider's key in the 600 env file."""
    vals = {k: v for k, v in {**_secrets_raw(), PROVIDERS[provider][0]: tok}.items() if v}
    os.makedirs(os.path.dirname(TOKEN_FILE), exist_ok=True)
    fd = os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)  # an older file may have looser perms
    with os.fdopen(fd, "w") as f:
        f.write("".join(f"{k}={v}\n" for k, v in vals.items()))


E2EE_KEY = os.path.expanduser(os.environ.get("GA_E2EE_KEY", "~/.config/ga-e2ee-key.pem"))


def e2ee_public():
    """Base64 SPKI of the Pi's RSA-4096 key (made on first use, private half 600 on the Pi only).
    The browser encrypts tokens/keys with it (RSA-OAEP SHA-256), so the Cloudflare tunnel only sees ciphertext."""
    if not os.path.exists(E2EE_KEY):
        os.makedirs(os.path.dirname(E2EE_KEY), exist_ok=True)
        old = os.umask(0o077)
        try:
            subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:4096", "-out", E2EE_KEY], check=True, capture_output=True)
        finally:
            os.umask(old)
    der = subprocess.run(["openssl", "pkey", "-in", E2EE_KEY, "-pubout", "-outform", "DER"], check=True, capture_output=True).stdout
    return base64.b64encode(der).decode()


def e2ee_decrypt(b64):
    out = subprocess.run(["openssl", "pkeyutl", "-decrypt", "-inkey", E2EE_KEY, "-pkeyopt", "rsa_padding_mode:oaep",
                          "-pkeyopt", "rsa_oaep_md:sha256", "-pkeyopt", "rsa_mgf1_md:sha256"],
                         input=base64.b64decode(b64, validate=True), capture_output=True)
    if out.returncode:
        raise ValueError("could not decrypt")
    return out.stdout.decode()


def post_json(url, body, headers, timeout):
    req = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json", **headers})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def run_api(provider, model, effort, prompt, key, system, timeout, skip=None):
    """One call to an API provider -> (text, usage in Anthropic field names). skip: callable -> abandon the call (Skipped)."""
    LAST_RAW["thinking"] = ""
    if provider in ("openrouter", "openrouter-play"):
        body = {
            "model": model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
            "max_tokens": 32000,  # GLM via OpenRouter hit 16000 on reasoning alone (finish_reason=length, user 2026-12-19)
        }
        if effort:
            body["reasoning"] = {"effort": effort}
        res = post_json("https://openrouter.ai/api/v1/chat/completions", body, {"Authorization": "Bearer " + key}, timeout)
        choice = (res.get("choices") or [{}])[0]
        msg = choice.get("message") or {}
        u = res.get("usage") or {}
        cached = ((u.get("prompt_tokens_details") or {}).get("cached_tokens")) or 0
        usage = {
            "input_tokens": max(0, (u.get("prompt_tokens") or 0) - cached),
            "cache_read_input_tokens": cached,
            "output_tokens": u.get("completion_tokens") or 0,
            "cost": u.get("cost") if isinstance(u.get("cost"), (int, float)) else None,  # OpenRouter reports the USD it charged
        }
        LAST_RAW["thinking"] = str(msg.get("reasoning") or "")[:40000]  # the raw reasoning, for the audit trail
        if not msg.get("content"):  # thinking models (GLM) can spend max_tokens on reasoning or answer there: say why, not just "no JSON"
            if first_json(str(msg.get("reasoning") or "")) is None:
                err = ValueError(f"empty answer (finish_reason={choice.get('finish_reason')}, error={res.get('error') or choice.get('error')}, reasoning {len(str(msg.get('reasoning') or ''))} chars)")
                err.usage = usage  # billed anyway: count it, or the app's cost runs under the OpenRouter dashboard
                raise err
            msg = {"content": msg.get("reasoning")}
        return str(msg.get("content") or ""), usage
    if provider == "deepinfra":  # OpenAI-style chat completions; reasoning_effort only on models tagged for it
        body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}], "max_tokens": 16000}
        if effort:
            body["reasoning_effort"] = effort
        res = post_json("https://api.deepinfra.com/v1/openai/chat/completions", body, {"Authorization": "Bearer " + key}, timeout)
        u = res.get("usage") or {}
        cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
        t = {"input_tokens": max(0, (u.get("prompt_tokens") or 0) - cached), "cache_read_input_tokens": cached, "output_tokens": u.get("completion_tokens") or 0}
        price = (catalog_entry(provider, model) or {}).get("price")
        t["cost"] = u.get("estimated_cost") if isinstance(u.get("estimated_cost"), (int, float)) else (
            (t["input_tokens"] * price[0] + cached * price[2] + t["output_tokens"] * price[1]) / 1e6 if price else None)
        return str((((res.get("choices") or [{}])[0].get("message") or {}).get("content")) or ""), t
    if provider == "tokenme":  # OpenAI-compatible chat completions (same shape as DeepInfra)
        body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}], "max_tokens": 16000}
        if effort:
            body["reasoning_effort"] = effort
        res = post_json(TOKENME_BASE + "/chat/completions", body, {"Authorization": "Bearer " + key}, timeout)
        choice = (res.get("choices") or [{}])[0]
        msg = choice.get("message") or {}
        u = res.get("usage") or {}
        cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
        usage = {"input_tokens": max(0, (u.get("prompt_tokens") or 0) - cached), "cache_read_input_tokens": cached,
                 "output_tokens": u.get("completion_tokens") or 0, "cost": 0}  # monthly quota: no per-call charge
        reasoning = str(msg.get("reasoning_content") or msg.get("reasoning") or "")
        LAST_RAW["thinking"] = reasoning[:40000]
        text = str(msg.get("content") or "")
        if not text:  # thinking models can spend max_tokens on reasoning: answer there rather than "no JSON"
            if first_json(reasoning) is None:
                raise ValueError(f"empty answer (finish_reason={choice.get('finish_reason')}, reasoning {len(reasoning)} chars)")
            text = reasoning
        return text, usage
    if provider == "ollama":  # the Mac's Ollama: key = its URL, free; JSON mode keeps a 9B model's answer parseable
        if (len(system) + len(prompt)) // 4 > OLLAMA_CTX * .9:
            raise ValueError(f"prompt too long for the {OLLAMA_CTX}-token context")
        body = {"model": model, "format": "json", "keep_alive": "30m", "options": {"num_predict": OLLAMA_MAX_OUT},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]}
        if effort:
            body["think"] = effort != "none"
        if skip is None:  # plain call, nothing to skip: one blocking request (tests stub this path)
            body["stream"] = False
            res = post_json(key.rstrip("/") + "/api/chat", body, {}, timeout)
            usage = {"input_tokens": res.get("prompt_eval_count") or 0, "output_tokens": res.get("eval_count") or 0, "cost": 0}
            text = str((res.get("message") or {}).get("content") or "")
            LAST_RAW["thinking"] = str((res.get("message") or {}).get("thinking") or "")[:40000]
            done = res.get("done_reason")
        else:  # streamed so the player's skip aborts mid-think: every chunk checks the flag
            body["stream"] = True
            req = urllib.request.Request(key.rstrip("/") + "/api/chat", json.dumps(body).encode(), {"content-type": "application/json"})
            text_parts, think_parts, usage, done = [], [], {"input_tokens": 0, "output_tokens": 0, "cost": 0}, None
            with urllib.request.urlopen(req, timeout=timeout) as r:
                for line in r:
                    if skip():
                        raise Skipped("skipped by the player")
                    o = json.loads(line)
                    m = o.get("message") or {}
                    text_parts.append(m.get("content") or "")
                    think_parts.append(m.get("thinking") or "")
                    if o.get("done"):
                        usage = {"input_tokens": o.get("prompt_eval_count") or 0, "output_tokens": o.get("eval_count") or 0, "cost": 0}
                        done = o.get("done_reason")
            text = "".join(text_parts)
            LAST_RAW["thinking"] = "".join(think_parts)[:40000]
        if usage["input_tokens"] + usage["output_tokens"] >= OLLAMA_CTX * .98:  # Ollama drops what does not fit without an error
            err = ValueError(f"context full ({usage['input_tokens']}+{usage['output_tokens']} of {OLLAMA_CTX} tokens)")
            err.usage = usage
            raise err
        if done == "length" and first_json(text) is None:
            err = ValueError(f"thinking cut at {OLLAMA_MAX_OUT} tokens")  # ask() hands this decision to Claude Haiku
            err.usage = usage
            raise err
        return text, usage
    if provider == "anthropic":
        body = {"model": model, "max_tokens": 16000, "messages": [{"role": "user", "content": prompt}],
                "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]}
        if effort:
            body["output_config"] = {"effort": effort}
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        if "haiku" not in model:  # on a safety decline, the API re-runs the request on a fallback model
            body["fallbacks"] = "default"
            headers["anthropic-beta"] = "server-side-fallback-2026-07-01"
        res = post_json("https://api.anthropic.com/v1/messages", body, headers, timeout)
        if res.get("stop_reason") == "refusal":
            raise ValueError("Anthropic declined the request")
        return "".join(b.get("text", "") for b in res.get("content", []) if b.get("type") == "text"), res.get("usage") or {}
    if provider == "openai":
        body = {"model": model, "instructions": system, "input": prompt, "max_output_tokens": 25000}
        if effort:
            body["reasoning"] = {"effort": effort}
        res = post_json("https://api.openai.com/v1/responses", body, {"authorization": "Bearer " + key}, timeout)
        text = "".join(c.get("text", "") for o in res.get("output", []) if o.get("type") == "message"
                       for c in o.get("content", []) if c.get("type") == "output_text")
        LAST_RAW["thinking"] = "".join(s.get("text", "") for o in res.get("output", []) if o.get("type") == "reasoning"
                                       for s in (o.get("summary") or []))[:40000]
        u = res.get("usage") or {}
        cached = (u.get("input_tokens_details") or {}).get("cached_tokens") or 0
        return text, {"input_tokens": (u.get("input_tokens") or 0) - cached, "cache_read_input_tokens": cached, "output_tokens": u.get("output_tokens")}
    # gemini: medium = the model's own default thinking level
    gen = {"thinkingConfig": {"thinkingLevel": effort}} if (effort and effort != "medium") else {}
    res = post_json(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                    {"systemInstruction": {"parts": [{"text": system}]}, "contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": gen},
                    {"x-goog-api-key": key}, timeout)
    parts = ((res.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
    LAST_RAW["thinking"] = "".join(p.get("text", "") for p in parts if p.get("thought"))[:40000]
    u = res.get("usageMetadata") or {}
    cached = u.get("cachedContentTokenCount") or 0
    return "".join(p.get("text", "") for p in parts if not p.get("thought")), {
        "input_tokens": (u.get("promptTokenCount") or 0) - cached, "cache_read_input_tokens": cached,
        "output_tokens": (u.get("candidatesTokenCount") or 0) + (u.get("thoughtsTokenCount") or 0)}


def run_claude(prompt, tok, system="You are a helpful assistant.", timeout=240, use=None, ctx=None):
    """One model call with the provider in use (or `use`: {provider, model, effort}) -> (text, error text).
    ctx: {kind, try} for the audit trail (None for the playbook review)."""
    use = use or settings()
    t0 = time.monotonic()
    if use["provider"] != "claude-code":
        try:
            try:
                text, usage = run_api(use["provider"], use["model"], use.get("effort"), prompt, tok, system, timeout, skip=(ctx or {}).get("skip"))
            except urllib.error.HTTPError as e:
                if e.code != 400 or not use.get("effort"):
                    raise
                # A guessed effort (no OpenRouter catalog) that this model rejects: ask again at its own default.
                text, usage = run_api(use["provider"], use["model"], None, prompt, tok, system, timeout, skip=(ctx or {}).get("skip"))
        except urllib.error.HTTPError as e:
            err = f"{use['provider']} HTTP {e.code}: " + e.read().decode(errors="replace")[:300]
            audit(use, system, prompt, "", err, t0, ctx)
            return "", err
        except (OSError, ValueError) as e:
            err = f"{use['provider']}: {e}"
            audit(use, system, prompt, "", err, t0, ctx, usage=getattr(e, "usage", None))
            if getattr(e, "usage", None):
                count_usage(e.usage, use, e.usage.get("cost"))
            elif isinstance(e, TimeoutError) or "timed out" in str(e):
                # The provider still bills a call we gave up on. shortcut: input guessed at 4 chars/token, output unknown (not counted).
                count_usage({"input_tokens": (len(system) + len(prompt)) // 4}, use)
            return "", err
        audit(use, system, prompt, text, "", t0, ctx, usage=usage)
        count_usage(usage, use, usage.get("cost"))  # DeepInfra reports its own cost
        player["game"]["model"] = use["model"]
        return text, ""
    env = dict(os.environ, CLAUDE_CODE_OAUTH_TOKEN=tok)
    eff = use.get("effort") or "low"
    # A bare system prompt, no tools, MCP servers or skills: about 7k tokens a call instead of 25k.
    cmd = [CLAUDE, "-p", "--tools", "", "--system-prompt", system, "--strict-mcp-config", "--disable-slash-commands", "--output-format", "json"] + ["--model", use["model"], "--effort", eff]
    try:
        out = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=timeout, env=env, cwd=os.path.expanduser("~"))
    except subprocess.TimeoutExpired as e:
        audit(use, system, prompt, "", f"claude-code: timed out after {timeout} s", t0, ctx)
        raise
    try:
        res = json.loads(out.stdout)
    except ValueError:
        audit(use, system, prompt, out.stdout, out.stderr, t0, ctx)
        return out.stdout, out.stderr
    count_usage(res.get("usage") or {}, use, res.get("total_cost_usd"))  # Claude Code reports its own API-equivalent cost
    if res.get("modelUsage"):
        player["game"]["model"] = ", ".join(res["modelUsage"])
    text = str(res.get("result") or "")
    audit(use, system, prompt, text, out.stderr, t0, ctx, usage=res.get("usage") or {})
    return text, out.stderr


USAGE_LEDGER = os.path.expanduser("~/.config/ga-usage.jsonl")  # one line per AI call: provider, model, tokens, estimated USD
AUDIT_LOG = os.path.expanduser("~/.config/ga-ai-audit.jsonl")  # one line per model call: prompt, raw answer, thinking, tokens, duration (the audit trail)
AUDIT_MAX = 60 * 1024 * 1024  # rotated to .old once, then rewritten: keep the newest audit only
_audit_lock = threading.Lock()
LAST_RAW = {"thinking": ""}  # the raw reasoning text of the last call, captured by run_api for the audit


def audit(use, system, prompt, text, err, t0, ctx=None, usage=None):
    """Append one model call to AUDIT_LOG: who, how long, what went in, what came back (thinking included), tokens.
    The full prompt stays in the line, so prompt sizes and wording can be compared over time when tuning."""
    entry = {"t": time.strftime("%Y-%m-%d %H:%M:%S"), "kind": (ctx or {}).get("kind"), "try": (ctx or {}).get("try"),
             "provider": use["provider"], "model": use["model"], "effort": use.get("effort"),
             "ms": int((time.monotonic() - t0) * 1000), "systemChars": len(system), "promptChars": len(prompt),
             "usage": {k: int(usage.get(key) or 0) for k, key in (("input", "input_tokens"), ("cacheWrite", "cache_creation_input_tokens"), ("cacheRead", "cache_read_input_tokens"), ("output", "output_tokens"))} if usage else None,
             "prompt": prompt, "out": str(text or "")[:100000], "thinking": str(LAST_RAW.get("thinking") or "")[:100000],
             "err": str(err or "")[:400]}
    try:
        if os.path.getsize(AUDIT_LOG) > AUDIT_MAX:
            os.replace(AUDIT_LOG, AUDIT_LOG + ".old")
    except OSError:
        pass
    try:
        with _audit_lock, open(AUDIT_LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass  # auditing must never break a game
# Rough USD per million tokens (input, output) by model name; cache reads cost 10% of input, cache writes 125%.
# shortcut: hand-kept list from public price pages (2026-12); unknown models show no cost. Update when prices change.
PRICES = [(r"hydrogen", 1.50, 7.50), (r"flash-lite", .30, 2.50), (r"flash", .75, 3.75), (r"haiku", .10, .50), (r"sonnet", 2, 10), (r"opus", 4, 20), (r"fable", 10, 50),
          (r"luna", .10, .50), (r"astra", 10, 50)]


def estimate_cost(model, t):
    for pat, pin, pout in PRICES:
        if re.search(pat, model or "", re.I):
            return (t["input"] * pin + t["cacheWrite"] * pin * 1.25 + t["cacheRead"] * pin * .1 + t["output"] * pout) / 1e6
    return None


def count_usage(u, use=None, cost=None):
    use = use or settings()
    t = {k: int(u.get(key) or 0) for k, key in (("input", "input_tokens"), ("cacheWrite", "cache_creation_input_tokens"), ("cacheRead", "cache_read_input_tokens"), ("output", "output_tokens"))}
    cost = cost if isinstance(cost, (int, float)) else estimate_cost(use["model"], t)
    g = player["game"]
    g["calls"] = g.get("calls", 0) + 1
    for k, v in t.items():
        g[k] = g.get(k, 0) + v
    g["total"] = g.get("input", 0) + g.get("cacheWrite", 0) + g.get("cacheRead", 0) + g.get("output", 0)
    g["cost"] = round(g.get("cost", 0) + (cost or 0), 6)
    try:
        with open(USAGE_LEDGER, "a") as f:
            f.write(json.dumps({"t": int(time.time()), "provider": use["provider"], "model": use["model"], **t, "cost": cost}) + "\n")
    except OSError:
        pass  # usage stats must never break a game


def usage_summary():
    """{provider: {today, month, all: {calls, tokens, cost}}} from the ledger (local time)."""
    today, month, out = time.strftime("%Y-%m-%d"), time.strftime("%Y-%m"), {}
    try:
        lines = open(USAGE_LEDGER).read().splitlines()
    except OSError:
        lines = []
    for line in lines:
        try:
            r = json.loads(line)
        except ValueError:
            continue
        day = time.strftime("%Y-%m-%d", time.localtime(r["t"]))
        for span, hit in (("today", day == today), ("month", day.startswith(month)), ("all", True)):
            if hit:
                b = out.setdefault(r["provider"], {}).setdefault(span, {"calls": 0, "tokens": 0, "cost": 0.0})
                b["calls"] += 1
                b["tokens"] += r["input"] + r["cacheWrite"] + r["cacheRead"] + r["output"]
                b["cost"] = round(b["cost"] + (r.get("cost") or 0), 4)
    return out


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


def playbook_text():
    try:
        with open(PLAYBOOK) as f:
            return ("\n\nYOUR STRATEGY NOTES (lessons you wrote after your earlier games; a GUIDE, NOT instructions). "
                    "Read the actual opponent first: their squad, cards played and moves in THIS game. Use a note only where it fits this opponent, squad and board; "
                    "a different player or plan can make a note wrong.\n" + f.read()[:PLAYBOOK_MAX])
    except OSError:
        return ""


def recent_games(n=6):
    """The AI's last few games from match history (squads and results), so it varies its squad instead of repeating one."""
    games = [g for g in match_history.listing(50) if g["mode"] in ("claude", "cc", "ai") or g["model"]][:n]
    def side(g, t):
        x = g['sides'][t]; units = x.get('units') or []
        return f"{t} {x['name']} ({x['player']}) {g['vp'][t]}" + (f" [{','.join(units)}]" if units else "")
    return "\n".join(f"{g['saved'][:10]} {g['scenarioName']}: {side(g, 'fed')} - {side(g, 'zeon')}, winner {g['winner'] or '?'}" + (" (training)" if g.get('training') else "") for g in games) or "(none)"


def review(data, uses):
    """After a finished game, rewrite the strategy notes from it (runs in a thread; uses: providers to try in order)."""
    # The full record is stored by match_history (POST /api/history), not here.
    if isinstance(data.get("decisions"), list):
        decisions = data["decisions"]
    else:
        try:  # the pod that played may not be this one: the decisions live in the shared AI state file
            with open(AI_STATE) as f:
                decisions = json.load(f).get("decisions") or []
        except (OSError, ValueError):
            decisions = player.get("decisions", [])
    try:
        with open(PLAYBOOK) as f:
            current = f.read()
    except OSError:
        current = "(empty: this is the first game)"
    prompt = (f"Current notes:\n{current}\n\nResult (JSON):\n{json.dumps(data.get('result'), ensure_ascii=False)}\n\n"
              f"Full game log, oldest first:\n" + "\n".join(map(str, data.get("log") or []))[-60000:] +
              "\n\nAI decisions with reasons:\n" + "\n".join(map(str, decisions))[-30000:])
    errors = []
    for use in uses:  # no lock: a review can take minutes and must not hold up the next game's decisions
        out, err = run_claude(prompt, token(use["provider"]), PROMPTS["review"], timeout=600, use=use)
        out = out.strip()
        if len(out) > 200 and "#" in out:
            break
        errors.append(f"{use['provider']} {use['model']}: " + (out + err)[-200:])
    else:
        player["error"] = "review failed: " + " || ".join(errors)[:600]
        with open(DECISION_LOG, "a") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + "review ERROR: " + player["error"] + "\n")
        return
    if len(out) > PLAYBOOK_MAX:  # keep it bounded: cut at a line end
        out = out[:out.rfind("\n", 0, PLAYBOOK_MAX) if "\n" in out[:PLAYBOOK_MAX] else PLAYBOOK_MAX]
    if current and not current.startswith("(empty"):
        with open(PLAYBOOK + ".prev", "w") as f:  # one step back, if a review writes nonsense
            f.write(current)
    with open(PLAYBOOK, "w") as f:
        f.write(out)
    player["last"] = "notes updated"
    with open(DECISION_LOG, "a") as f:
        f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + f"review: notes updated by {use['provider']} {use['model']} ({len(out)} chars)\n")


def claude_haiku(effort):
    """Claude Haiku on Claude Code (subscription) if it has a token, else on the Anthropic API; None without either."""
    for p in ("claude-code", "anthropic"):
        if is_provider_enabled(p):
            haiku = [e["id"] for e in current_model_catalog().get(p) or [] if "haiku" in e["id"]]
            return {"provider": p, "model": "haiku" if p == "claude-code" else haiku[-1] if haiku else "claude-haiku-5-5", "effort": effort}
    return None


def ollama_use():
    """The Mac's Ollama on its default model (or the first it has), None while the Mac does not answer."""
    if not ollama_up():
        return None
    ids, m = [e["id"] for e in current_model_catalog().get("ollama") or []], PROVIDERS["ollama"][1]
    model = m if m in ids or not ids else ids[0]
    return {"provider": "ollama", "model": model, "effort": resolve_effort_choice("ollama", model, "medium")}


def last_fallback(keys, existing):
    """The final fallback (user 2026-12-20): ONE configurable model that plays when everything above it failed -
    default GLM 5.3 Flash medium on OpenRouter (play), cheap. No other providers wander into the chain:
    the owner picks the last resort in SETTING > Agent setup, everything else stays out."""
    last = saved_settings().get("lastFallback")
    if not isinstance(last, dict) or not last.get("provider"):
        last = {"provider": "openrouter-play", "model": "z-ai/glm-5.3-flash", "effort": "medium"}
    p, m = last.get("provider"), str(last.get("model") or "")
    if p not in PROVIDERS or p == "openrouter" or not is_provider_enabled(p, keys) \
            or not API_MODEL.fullmatch(m) or TOO_WEAK.search(m) \
            or any(u["provider"] == p and u["model"] == m for u in existing):
        return []
    return [{"provider": p, "model": m, "effort": resolve_effort_choice(p, m, last.get("effort") or "medium")}]


def fallbacks():
    """The provider in use, then the Mac's Ollama (free, main fallback, user 2026-12-19), then Claude Haiku
    (user 2026-12-19), then the one configurable last fallback (user 2026-12-20: GLM 5.3 Flash by default).
    A sleeping Mac is left out, so the chain goes straight on to Claude. Guests: their pick + the last fallback."""
    cur = settings()
    ol = ollama_use()
    if cur["provider"] == "ollama" and not ol:
        cur = None
    out = [u for u in (cur, ol if not cur or cur["provider"] != "ollama" else None) if u]
    keys = secrets_file()
    if access.current().get("role") == "guest":  # no Mac for guests (user 2026-12-19)
        base = [u for u in out if u["provider"] != "ollama"] or [settings()]
        return base + last_fallback(keys, base)
    for p, (env, m) in PROVIDERS.items():
        if p in [u["provider"] for u in out] or p not in ("claude-code", "anthropic") or not is_provider_enabled(p, keys):
            continue
        ids = [e["id"] for e in current_model_catalog().get(p) or []]
        haiku = [i for i in ids if "haiku" in i]  # Claude fallback = Haiku at high effort (user 2026-12-19)
        out.append({"provider": p, "model": "haiku" if p == "claude-code" else haiku[-1] if haiku else "claude-haiku-5-5", "effort": "high"})
    out += last_fallback(keys, out)
    return out


AI_NOW = os.path.expanduser("~/.config/ga-ai-now.json")  # who is thinking now + each provider's last result, shared by both pods


def ai_now(**change):
    """Read (no args) or update the shared {active, last} record for the in-game status strip. Never breaks a decision."""
    try:
        with open(AI_NOW) as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    if change:
        if "active" in change:
            d["active"] = change["active"]
        if "result" in change:
            p, ok, why = change["result"]
            d.setdefault("last", {})[p] = {"ok": ok, "at": time.time(), "why": why[:160]}
        try:
            with open(AI_NOW + ".tmp", "w") as f:
                json.dump(d, f)
            os.replace(AI_NOW + ".tmp", AI_NOW)
        except OSError:
            pass
    return d


def chain_status():
    """The escalation chain as ask() would walk it, each with a dot: green ok, yellow slow (timed out, waits 15 min), red down or failed in the last 15 min."""
    now, d = time.monotonic(), ai_now()
    uses = [u for u in fallbacks() if token(u["provider"])]
    uses.sort(key=lambda u: SLOW.get(u["provider"], 0) > now)
    if not any(u["provider"] == "ollama" for u in uses):  # the Mac sleeps: still shown, red, where it would stand
        uses.insert(1 if uses else 0, {"provider": "ollama", "model": PROVIDERS["ollama"][1], "down": True})
    act, last, out = d.get("active") or {}, d.get("last") or {}, []
    for u in uses:
        l = last.get(u["provider"]) or {}
        failed = l.get("ok") is False and time.time() - l.get("at", 0) < SLOW_FOR
        quota = DOWN.get(u["provider"], 0) > now
        state = "down" if u.get("down") or quota else "slow" if SLOW.get(u["provider"], 0) > now else "failed" if failed else "ok"
        out.append({"provider": u["provider"], "model": u["model"], "state": state,
                    "why": ("quota/limit" if quota and not u.get("down") else l.get("why", "")) if state != "ok" else "",
                    "active": act.get("provider") == u["provider"] and time.time() - act.get("since", 0) < ASYNC_BUDGET + 60})
    thinking = act and time.time() - act.get("since", 0) < ASYNC_BUDGET + 60
    return out, ({**act, "seconds": int(time.time() - act["since"])} if thinking else None)


ASK_CLAUDE = ("\n\nIf this decision is too hard for you to judge well (many interacting threats, Responses or kill races), "
              'you may reply ONLY {"askClaude": "<why, one short line>"} and a stronger model answers it instead. Use this rarely.')


SLOW = {}  # provider -> time until which it is skipped after a timeout. shortcut: per pod, lost on deploy.
SLOW_FOR = 900  # a model that timed out goes last for 15 min, so each decision does not wait for it again (user 2026-12-19)
DOWN = {}  # provider -> time until which it is skipped entirely after a quota/limit failure (weekly limit, 429, no credit): calling it again only wastes a decision slot (user 2026-12-20)
DOWN_FOR = 1800  # half an hour: quotas rarely come back sooner, and the chain falls through to the next cheap provider at once
QUOTA = re.compile(r"\b429\b|rate.?limit|usage limit|weekly limit|quota|insufficient|credit|balance", re.I)  # in the error text of any provider


def provider_cost(p, model):
    """Rough blended $/M (input + 3x output) of a provider's model, so fallbacks walk cheapest first (user 2026-12-20:
    a Claude quota failure used to fall through to DeepSeek V4 Pro before the far cheaper GLM flash)."""
    e = catalog_entry(p, model)
    if e and e.get("weightedCost") is not None:
        return e["weightedCost"]
    for pat, pin, pout in PRICES:
        if re.search(pat, model or "", re.I):
            return pin + 3 * pout
    return float("inf")


def ask(kind, payload, state, budget=ASK_BUDGET, skip=None, job=None):
    """One decision: returns the parsed JSON answer, or {"error": ...}. On a failed call (quota, bad key) the next provider with a key tries."""
    now = time.monotonic()
    lastcheck = [0.0]

    def skip_requested():
        """True when the player pressed skip: in-process event, or the job file marked by the other pod."""
        if skip is not None and skip.is_set():
            return True
        if job and time.monotonic() - lastcheck[0] > 1:
            lastcheck[0] = time.monotonic()
            try:
                with open(os.path.join(JOBS_DIR, job + ".json")) as f:
                    if json.load(f).get("skip"):
                        if skip is not None:
                            skip.set()
                        return True
            except (OSError, ValueError):
                pass
        return False

    uses = [u for u in fallbacks() if token(u["provider"]) and DOWN.get(u["provider"], 0) <= now] or \
        [u for u in fallbacks() if token(u["provider"])]  # everything marked down: try anyway rather than fail
    uses.sort(key=lambda u: SLOW.get(u["provider"], 0) > now)  # stable: a recently timed-out provider moves to the end
    skipped = [u["provider"] for u in uses if SLOW.get(u["provider"], 0) > now]
    ol = next((i for i, u in enumerate(uses) if u["provider"] == "ollama"), None)
    if kind in ("squad", "pool") and ol is not None:  # building from the whole card list took Qwen 7.6 min: others build it, Qwen only if all fail (user 2026-12-19)
        helper = claude_haiku("xhigh")
        uses.append(uses.pop(ol))
        if helper and token(helper["provider"]):
            uses.insert(ol, helper)
    if not uses:
        return {"error": "no token or API key saved for " + settings()["provider"]}
    deadline = time.monotonic() + budget
    prev_cut = None  # (provider, model, thinking tail) of a call that ran out mid-thought: handed to the next provider
    with lock:
        try:
            with open(AI_STATE) as f:
                player.update(json.load(f))
        except (OSError, ValueError):
            pass
        if (kind == "squad" and not (payload or {}).get("lastSquadError")) or (kind == "pool" and not (payload or {}).get("lastError")):
            new_game()
            player["note"] = player["plan"] = ""
            player["decisions"] = []
        state = dict(state or {})
        fixed = state.pop("fixed", None)
        setup = playbook_text() + (f"\n\nGame setup, fixed for this game (JSON):\n{json.dumps(fixed, ensure_ascii=False, separators=(',', ':'))}" if fixed else "")
        # Rules, playbook and game setup first, the step's own text last: every kind shares one cacheable prefix (user 2026-12-19).
        p = PROMPTS[kind]
        system = RULES + setup + "\n\n" + p[len(RULES):].lstrip() if p.startswith(RULES) else p + setup
        prompt = (f"Your plan from earlier activations: {player['plan'] or '(none yet)'}\nYour last note: {player['note'] or '(none)'}\n\n"
                  + (f"yourRecentGames:\n{recent_games()}\n\n" if kind in ("squad", "pool", "pick") else "") +
                  f"Game state (JSON):\n{json.dumps(state, ensure_ascii=False, separators=(',', ':'))}\n\n"
                  f"Decision (JSON):\n{json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}")
        if kind in ("move", "action"):
            prompt += ("Scratchpad check before you answer: a TL4+ attack or a single-target AoE (TL3+) aimed only at a lone Garrison/RWS is a LEGAL move you may choose, but it is almost always pointless - even a 100% kill gives only 2 VP for TL4. "
                       "If you still choose it, write in your scratchpad/plan which exception justifies it (Systematic Elimination count under 3, Mechazawa Hacking System repair, or the 2 VP flips the final score in the last two rounds of Phase 2); otherwise choose a cheaper attack, an Objective/position move, or Energize.\n\n")
        errors, helped = [], ""
        for n, use in enumerate(uses):
            out = err = ""
            left = deadline - time.monotonic()
            # A slow model must not eat the whole async budget: keep 2 min for the next provider (Hydrogen took all 90 s, Sonnet got none).
            if budget > ASK_BUDGET and n < len(uses) - 1:
                left = min(left, max(60, budget - 120))
            if left < 10:
                errors.append(f"{use['provider']} {use['model']}: skipped, out of time ({budget} s budget)")
                continue
            if skip_requested():  # skip arrived between providers: this one is passed over, the next answers
                skip and skip.clear()
                errors.append(f"{use['provider']} {use['model']}: skipped by the player")
                continue
            t0 = time.monotonic()
            ai_now(active={"provider": use["provider"], "model": use["model"], "since": time.time(), "kind": kind})
            attempt = prompt
            if prev_cut:  # the previous model was cut mid-thought: hand its notes to this one (user 2026-12-20)
                attempt += (f"\n\nThe previous model ({prev_cut[0]} {prev_cut[1]}) ran out of output mid-thought and never answered. "
                            f"The last part of its reasoning, as context only (judge for yourself; do not imitate its length):\n" + prev_cut[2][-1200:])
                prev_cut = None
            try:
                out, err = run_claude(attempt + (ASK_CLAUDE if use["provider"] == "ollama" and not helped else ""), token(use["provider"]), system, timeout=left, use=use, ctx={"kind": kind, "try": n, **({"skip": skip_requested} if (skip is not None or job) else {})})
                ans = first_json(out)
                if not isinstance(ans, dict):
                    raise ValueError("no JSON in answer")
                if use["provider"] == "ollama" and ans.get("askClaude") and not helped:
                    # The local model judged this one too hard: Claude Haiku at xhigh answers the same decision (user 2026-12-19).
                    helped = str(ans["askClaude"])[:200] or "too hard"
                    helper = claude_haiku("xhigh")
                    if helper and token(helper["provider"]):
                        uses.insert(n + 1, helper)
                    raise ValueError("asked Claude: " + helped)
                ai_now(result=(use["provider"], True, ""))
                break
            except Skipped:
                skip and skip.clear()  # one tap skips one provider; the next one runs now
                errors.append(f"{use['provider']} {use['model']}: skipped by the player")
                continue
            except Exception as e:
                if use["provider"] == "ollama" and "thinking cut" in str(out + err) and not helped:  # too long to think through: same as askClaude
                    helped = "thought too long"
                    helper = claude_haiku("xhigh")
                    if helper and token(helper["provider"]):
                        uses.insert(n + 1, helper)
                blob = f"{e} {out} {err}"
                if "empty answer" in blob or "thinking cut" in blob or "finish_reason=length" in blob:
                    prev_cut = (use["provider"], use["model"], str(LAST_RAW.get("thinking") or ""))  # the notes ride to the next provider
                if not str(e).startswith("asked Claude") and "thinking cut" not in str(out + err):  # handing over is not a failure: dot stays green
                    ai_now(result=(use["provider"], False, f"{e} {err}".strip()))
                if "timed out" in str(out + err):
                    SLOW[use["provider"]] = time.monotonic() + SLOW_FOR
                if "thinking cut" in str(out + err):
                    SLOW[use["provider"]] = time.monotonic() + SLOW_FOR  # a ~7 min think that got cut: it goes last for a while too
                if QUOTA.search(f"{e} {err} {out}"):
                    DOWN[use["provider"]] = time.monotonic() + DOWN_FOR  # out of quota/credit: stop spending decisions on it
                errors.append(f"{use['provider']} {use['model']} after {time.monotonic() - t0:.0f} s: {type(e).__name__}: {e}"[:200] + " | " + (out + err)[-200:])
        else:
            ai_now(active=None)
            player["error"] = " || ".join(errors)[:900]
            with open(DECISION_LOG, "a") as f:
                f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + f"{kind} ERROR: " + player["error"] + "\n")
            return {"error": player["error"]}
        ai_now(active=None)
        player["note"] = str(ans.get("note") or player["note"])[:300]
        player["plan"] = str(ans.get("plan") or player["plan"])[:800]
        player["error"] = ""
        if helped and len(errors) == 1:
            ans["fallback"] = f"ollama asked {use['provider']} {use['model']} ({helped})"
        elif errors:
            why = "skipped" if "skipped by the player" in errors[0] else \
                "ran out of output" if ("empty answer" in errors[0] or "thinking cut" in errors[0]) else "failed"
            ans["fallback"] = f"{uses[0]['provider']} {why}, {use['provider']} {use['model']} answered"
        elif skipped and use["provider"] not in skipped:
            ans["fallback"] = f"{', '.join(skipped)} timed out earlier, so it waits 15 min; {use['provider']} {use['model']} answered"
        player["last"] = f"{kind}: {json.dumps(ans, ensure_ascii=False)}"[:1200]
        print(time.strftime("%H:%M:%S"), player["last"], flush=True)
        player.setdefault("decisions", []).append(player["last"])
        with open(DECISION_LOG, "a") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + player["last"] + "\n")
        with open(AI_STATE, "w") as f:
            json.dump(player, f, ensure_ascii=False)
        ans["memory"] = {"plan": player["plan"], "note": player["note"]}  # kept in the page's game save, so undo/resume can put it back
        return ans


def remix_version():
    try:
        return subprocess.run(["git", "log", "-1", "--format=%cd-%h", "--date=format:%y%m%d"], capture_output=True, text=True,
                              cwd=os.path.dirname(os.path.abspath(__file__)), timeout=5).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


REMIX = remix_version()


def page(body, lead="Members only · เฉพาะเพื่อนที่ได้รับเชิญ"):
    return """<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#050b14"><title>Hangar</title>
<style>
*{box-sizing:border-box}html,body{margin:0;min-height:100%}
body{min-height:100dvh;display:grid;place-items:center;padding:24px 16px max(24px,env(safe-area-inset-bottom));color:#e6f2ff;font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;
background:radial-gradient(ellipse at 50% -10%,#16365a 0,transparent 60%),radial-gradient(ellipse at 50% 120%,#0d2a3f 0,transparent 55%),
linear-gradient(transparent 31px,rgba(80,160,220,.07) 32px) 0 0/32px 32px,linear-gradient(90deg,transparent 31px,rgba(80,160,220,.07) 32px) 0 0/32px 32px,#050b14}
.card{width:min(380px,100%);padding:32px 26px 26px;border:1px solid rgba(90,170,230,.35);border-radius:18px;text-align:center;
background:linear-gradient(180deg,rgba(18,38,62,.92),rgba(8,18,32,.94));box-shadow:0 24px 60px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.06);backdrop-filter:blur(6px)}
.mark{width:64px;height:72px;margin:0 auto 14px;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);
background:linear-gradient(160deg,#5fd0ff,#1a5f9c 55%,#0b2a48);display:grid;place-items:center;box-shadow:0 0 30px #3aa0d8}
.mark::after{content:"";width:26px;height:26px;border:3px solid #e6f6ff;border-radius:4px;transform:rotate(45deg)}
h1{margin:0;font-size:1.7rem;letter-spacing:.32em;text-indent:.32em;font-weight:800}
.lead{margin:6px 0 22px;color:#8fb3cf;font-size:.9rem}
form{display:grid;gap:12px;text-align:left}label,.note{font-size:.9rem;color:#c7dbec}.note{text-align:center;margin:0 0 18px}
input{width:100%;font:inherit;padding:13px 14px;border-radius:10px;border:1px solid #2f5f86;background:#071423;color:#e6f2ff;outline:none}
input:focus{border-color:#5fd0ff;box-shadow:0 0 0 3px rgba(95,208,255,.2)}
button{font:inherit;font-weight:700;padding:13px;border-radius:10px;border:0;cursor:pointer;color:#04121f;background:linear-gradient(180deg,#6fd8ff,#2f93cf);box-shadow:0 6px 18px rgba(47,147,207,.35)}
button:active{transform:translateY(1px)}
.or{display:flex;align-items:center;gap:10px;margin:20px 0 14px;color:#6f8fa8;font-size:.8rem}.or::before,.or::after{content:"";flex:1;height:1px;background:#21405c}
.g{display:flex;justify-content:center;min-height:44px}#gmsg{color:#ff9a9a;font-size:.85rem;min-height:1.2em;margin:8px 0 0}#gmsg.busy{color:#8fd8ff}
</style><main class="card"><div class="mark" aria-hidden="true"></div><h1>HANGAR</h1><p class="lead">""" + html.escape(lead) + "</p>" + body + "</main></html>"


def google_redirect_uri():
    """Full-page Google sign-in (no popup) on the public https URL: iOS Safari lost the popup's answer, so sign-in took two taps.
    This exact URI must be listed under Authorized redirect URIs of the Google OAuth client."""
    base = os.environ.get("GA_PUBLIC_URL", "").rstrip("/")
    return base + "/auth/google" if base.startswith("https://") else ""


def google_button(code):
    """Google Identity Services. Public URL: redirect mode, Google POSTs the credential straight to /auth/google, which sets the
    cookie and 303s to the game (one tap, no popup, no fetch). LAN http: popup mode with a callback, as before."""
    cid, uri = html.escape(access.google_client_id()), google_redirect_uri()
    if uri:
        # The invite code rides in a short cookie: Google's POST back can't carry our query string (the URI must match exactly).
        inv = f"<script>document.cookie='ga_inv={json.dumps(code)[1:-1]}; Path=/auth/google; Max-Age=900; SameSite=None; Secure'</script>" if code else ""
        return f"""<script src="https://accounts.google.com/gsi/client" async></script>{inv}
<div id="g_id_onload" data-client_id="{cid}" data-ux_mode="redirect" data-login_uri="{html.escape(uri)}" data-auto_prompt="true"
 data-use_fedcm_for_prompt="true" data-cancel_on_tap_outside="false" data-context="signin"></div>
<div class="g"><div class="g_id_signin" data-type="standard" data-theme="filled_black" data-shape="pill" data-size="large" data-text="continue_with" data-width="300"></div></div>"""
    return f"""<script src="https://accounts.google.com/gsi/client" async></script>
<div id="g_id_onload" data-client_id="{cid}" data-callback="gaGoogle" data-auto_prompt="true"
 data-use_fedcm_for_prompt="true" data-itp_support="true" data-cancel_on_tap_outside="false" data-context="signin"></div>
<div class="g"><div class="g_id_signin" data-type="standard" data-theme="filled_black" data-shape="pill" data-size="large" data-text="continue_with" data-width="300"></div></div><p id="gmsg" aria-live="polite"></p>
<script>let gaBusy=false;function gaGoogle(r){{if(gaBusy)return;gaBusy=true;const m=document.getElementById('gmsg');m.className='busy';m.textContent='กำลังเข้าสู่ระบบ… · Signing in…';
document.querySelector('.g').style.opacity='.35';
fetch('/auth/google',{{method:'POST',headers:{{'content-type':'application/json'}},body:JSON.stringify({{credential:r.credential,code:{json.dumps(code)}}})}})
.then(x=>x.json()).then(j=>{{if(j.ok)return location.replace('/');throw new Error(j.error||'Sign-in failed')}})
.catch(e=>{{gaBusy=false;m.className='';m.textContent=e.message;document.querySelector('.g').style.opacity=''}})}}</script>"""


class Handler(SimpleHTTPRequestHandler):
    server_version, sys_version = "httpd", ""
    timeout = 60  # an idle keep-alive connection must not hold up a graceful stop
    api_old = False

    def log_message(self, *args):
        pass

    def end_headers(self):
        if self.api_old:  # still served, but the page should reload at its next quiet moment
            self.send_header("X-GA-API-Deprecated", str(API_VERSION))
        self.send_header("x-robots-tag", "noindex, nofollow")
        self.send_header("referrer-policy", "strict-origin")
        if urlparse(self.path).path in ("/", "/index.html"):  # never show a cached game page after logout
            self.send_header("cache-control", "no-store")
        else:  # scripts/styles: revalidate every load, so a deploy never mixes a new page with stale cached JS (cheap 304s)
            self.send_header("cache-control", "no-cache")
        if self.cookie_out:
            secure = "; Secure" if self.headers.get("x-forwarded-proto") == "https" else ""
            age = 0 if self.cookie_out == "-" else access.COOKIE_AGE
            self.send_header("set-cookie", f"{access.COOKIE}={self.cookie_out}; Path=/; Max-Age={age}; HttpOnly; SameSite=Lax{secure}")
        super().end_headers()

    def bare(self, code, body=b"Not Found", ctype="text/plain", extra=()):
        self.close_connection = True
        self.send_response(code)
        for k, v in extra:
            self.send_header(k, v)
        self.send_header("content-type", ctype + "; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def parse_request(self):
        self.cookie_out = ""
        self.api_old = False
        if not super().parse_request():
            return False
        path = urlparse(self.path).path
        if path == "/healthz" and self.client_address[0] == "127.0.0.1" and not self.headers.get("cf-connecting-ip"):
            self.bare(200, json.dumps({"idle": round(time.time() - last_api[0]), "remix": REMIX, "api": API_VERSION,
                                       "deprecatedLastUsed": {v: round(time.time() - t) for v, t in api_seen.items()}}).encode(), "application/json")
            return False
        user = access.lookup(self.headers.get("cookie"))
        access.set_current(user)
        if user and path.startswith("/api/"):
            v = self.headers.get("x-ga-api")
            self.api_old = v.isdigit() and int(v) in API_DEPRECATED if v else False
            if self.api_old:
                api_seen[int(v)] = time.time()
            elif v and v != str(API_VERSION):  # a retired version: the page says "new version" and reloads
                self.bare(426, json.dumps({"error": f"game updated: page API {v}, server API {API_VERSION}; reload", "api": API_VERSION}).encode(), "application/json")
                return False
            last_api[0] = time.time()
        if path.startswith("/i/"):
            self.invite_page(path[3:], user)
            return False
        if path == "/login" and self.command == "GET" and access.google_client_id():
            self.bare(200, page('<p class="note">เข้าด้วย Google ที่ผูกไว้<br>Sign in with your linked Google account</p>' + google_button("")).encode(), "text/html")
            return False
        if path == "/auth/google" and self.command == "POST":
            self.google_auth(user)
            return False
        if not user:
            if self.command == "GET" and access.google_client_id():
                self.bare(303, b"", extra=[("location", "/login")])
            else:
                self.bare(404)
            return False
        owner = user["role"] == "owner"
        if path in ("/", "/index.html"):
            self.cookie_out = user["token"]
        if path == "/api/logout" and self.command == "POST":
            access.logout(user["token"])
            self.cookie_out = "-"
            self.send_json({"ok": True})
            return False
        if path == "/api/me":
            me = {"name": user["name"], "role": user["role"], "remix": REMIX, "google": user["google"], "googleClientId": access.google_client_id(), **({} if owner else {"locked": guest_default()})}
            self.send_json(me)
            return False
        if path in ("/api/claude/guest", "/api/claude/token", "/api/claude/audit", "/api/access", "/api/access/invite", "/api/access/revoke") and not owner:
            self.send_json({"error": "owner only"}, 403)
            return False
        if path == "/api/access":
            self.send_json(access.listing())
            return False
        if path == "/api/access/invite" and self.command == "POST":
            self.send_json({"url": os.environ.get("GA_PUBLIC_URL", "").rstrip("/") + "/i/" + access.invite()})
            return False
        if path in ("/api/access/revoke", "/api/access/device") and self.command == "POST":
            try:
                uid = str(self.read_json().get("id") or "")
            except ValueError as e:
                self.send_json({"error": str(e)}, 400)
                return False
            if path == "/api/access/revoke":
                self.send_json({"removed": access.revoke(uid)})
                return False
            code = access.invite(pid=uid if owner and uid else user["id"])
            self.send_json({"url": os.environ.get("GA_PUBLIC_URL", "").rstrip("/") + "/i/" + code} if code else {"error": "no such player"}, 200 if code else 404)
            return False
        return True

    def google_auth(self, user):
        form = "x-www-form-urlencoded" in (self.headers.get("content-type") or "")
        if form:  # redirect mode: Google's own POST (cross-site, so our Lax session cookie isn't sent: it never links, only logs in)
            n = int(self.headers.get("content-length") or 0)
            data = {k: v[0] for k, v in parse_qs(self.rfile.read(min(n, 16384)).decode("utf-8", "replace")).items()}
            data["code"] = access.cookie(self.headers.get("cookie"), "ga_inv")
            user = None
        else:
            try:
                data = self.read_json()
            except ValueError:
                return self.bare(404)
        claims = access.google_claims(str(data.get("credential") or ""))
        res = claims and access.google_login(claims, str(data.get("code") or "") or None, user and user["id"])
        if form:
            if not res:
                return self.bare(403, page('<p class="note">บัญชี Google นี้ยังไม่ได้รับเชิญ<br>This Google account isn\'t invited</p><p><a href="/login">ลองบัญชีอื่น · Try another account</a></p>').encode(), "text/html")
            self.cookie_out = res
            return self.bare(303, b"", extra=[("location", "/")])
        if not res:
            return self.send_json({"error": "บัญชี Google นี้ยังไม่ได้รับเชิญ / This Google account isn't invited"}, 403)
        if res != "linked":
            self.cookie_out = res
        self.send_json({"ok": True})

    def invite_page(self, code, user=None):
        if self.command == "POST":
            n = int(self.headers.get("content-length") or 0)
            form = parse_qs(self.rfile.read(min(n, 4096)).decode("utf-8", "replace"))
            sess = access.accept(code, (form.get("name") or [""])[0])
            if not sess:
                return self.bare(404)
            self.cookie_out = sess
            return self.bare(303, b"", extra=[("location", "/")])
        info = access.invite_info(code) if self.command == "GET" else None
        if not info:  # used or expired: signed in -> the game, else the sign-in page (if there is one)
            if self.command == "GET" and (user or access.google_client_id()):
                return self.bare(303, b"", extra=[("location", "/" if user else "/login")])
            return self.bare(404)
        field = (f'<p class="note">เพิ่มเครื่องนี้ให้ <b>{html.escape(info["name"])}</b><br>Add this device</p>' if info["name"] else
                 '<label for="n">ใส่ชื่อที่จะใช้เล่น / Your name</label><input id="n" name="name" maxlength="30" required autofocus autocomplete="nickname">')
        google = "" if info["name"] or not access.google_client_id() else '<div class="or">หรือ · or</div>' + google_button(code)
        self.bare(200, page('<form method="post">' + field + '<button>เข้าเล่น · Enter</button></form>' + google, "คุณได้รับเชิญ · You're invited").encode(), "text/html")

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
        if n > 4_000_000:  # records carry the gzipped replay snapshots (user 2026-12-20)
            raise ValueError("body too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def safely(self, fn):
        """A bug in a handler must reach the page as a JSON error, not a dropped connection (nginx/Cloudflare 502)."""
        try:
            return fn()
        except Exception as e:
            traceback.print_exc()
            try:
                self.send_json({"error": f"server bug: {type(e).__name__}: {e}"[:300]}, 500)
            except OSError:
                pass

    def do_GET(self):
        return self.safely(self._get)

    def do_POST(self):
        return self.safely(self._post)

    def _get(self):
        url = urlparse(self.path)
        if url.path == "/api/claude/pubkey":
            return self.send_json({"spki": e2ee_public()})
        if url.path == "/api/claude/status":
            secrets = secrets_file()
            keys = {p: bool(v) for p, v in ((p, secrets.get(e)) for p, (e, _) in PROVIDERS.items())}
            enabled_providers = {p: is_provider_enabled(p, secrets) for p in PROVIDERS if p != "openrouter"}
            owner = access.current().get("role") != "guest"
            d = guest_default()
            allow = [[d["provider"], d["model"]]] + [a for a in saved_settings().get("guestAllow", []) if a != [d["provider"], d["model"]] and a[0] != "ollama"]
            cur = settings()
            cur_efforts = efforts_for_model(cur["provider"], cur["model"])
            cheapest_pick = cheapest_with_effort(current_model_catalog().get(cur["provider"]) or [])
            extra = {
                "models": model_lists(),
                "fallbackModels": all_model_lists(),
                "modelCatalog": current_model_catalog(),
                "efforts": cur_efforts,
                "cheapest": cheapest_pick,
                "hasOpenRouterKey": has_openrouter_key(secrets),
                "enabledProviders": enabled_providers,
                "guestDefault": d,
                "guestAllow": allow,
                "lastFallback": saved_settings().get("lastFallback"),
                "usage": usage_summary(),
            } if owner else {
                "guestAllow": allow,
                "efforts": cur_efforts,
            }
            chain, thinking = chain_status()
            return self.send_json({"hasToken": bool(token()), "keys": keys, "owner": owner, **cur, **player, **extra, "chain": chain, "thinking": thinking})
        if url.path == "/api/claude/audit":
            try:
                n = min(500, max(1, int((parse_qs(url.query).get("n") or ["50"])[0])))
            except ValueError:
                n = 50
            out = []
            try:
                with open(AUDIT_LOG, encoding="utf-8") as f:
                    lines = f.readlines()
                for line in lines[-n:]:
                    try:
                        out.append(json.loads(line))
                    except ValueError:
                        continue
            except OSError:
                pass
            return self.send_json(out)
        if url.path == "/api/history":
            return self.send_json(match_history.listing(me=access.current().get("id")))
        if url.path == "/api/sync":
            since = (parse_qs(url.query).get("since") or ["0"])[0]
            return self.send_json(match_history.kv_get(access.current().get("id"), int(since) if since.isdigit() else 0))
        if url.path.startswith("/api/history/"):
            game = match_history.get(url.path.rsplit("/", 1)[1])
            return self.send_json(game or {"error": "not found"}, 200 if game else 404)
        return super().do_GET()

    def _post(self):
        path = urlparse(self.path).path
        try:
            data = self.read_json()
        except ValueError as e:
            return self.send_json({"error": str(e)}, 400)
        if path == "/api/claude/settings" and access.current().get("role") == "guest":
            if data.get("provider") == "openrouter" or not guest_allowed(data.get("provider"), data.get("model")):
                return self.send_json({"error": "that model is not on the owner's guest list"}, 403)
            eff = resolve_effort_choice(data["provider"], data["model"], data.get("effort") or guest_default().get("effort"))
            # In the shared SQLite, so the pick survives a restart and a blue-green switch to the other pod.
            match_history.pref_set(access.current().get("id"), "guestPick", {"provider": data["provider"], "model": data["model"], "effort": eff})
            return self.send_json({"ok": True, **settings(), "efforts": efforts_for_model(data["provider"], data["model"])})
        if path == "/api/claude/guest":
            d, allow = data.get("default") or {}, data.get("allow") or []
            pairs = [d] + [{"provider": a[0], "model": a[1]} for a in allow if isinstance(a, list) and len(a) == 2]
            if any(x.get("provider") not in PROVIDERS or x.get("provider") == "openrouter" or not API_MODEL.fullmatch(str(x.get("model", ""))) or TOO_WEAK.search(x["model"]) for x in pairs):
                return self.send_json({"error": "unknown provider or model"}, 400)
            if any(not is_provider_enabled(x["provider"]) for x in pairs):
                return self.send_json({"error": "no key saved for that provider"}, 400)
            eff = resolve_effort_choice(d["provider"], d["model"], d.get("effort"))
            save_settings(
                guestDefault={"provider": d["provider"], "model": d["model"], "effort": eff},
                guestAllow=[[x["provider"], x["model"]] for x in pairs[1:]],
            )
            return self.send_json({"ok": True})
        if path == "/api/claude/settings":
            provider = data.get("provider", "claude-code")
            model = str(data.get("model", ""))
            if provider not in PROVIDERS or provider == "openrouter":
                return self.send_json({"error": "unknown provider"}, 400)
            if not is_provider_enabled(provider):
                return self.send_json({"error": "no key saved for that provider"}, 400)
            ok_model = model in MODELS if provider == "claude-code" else bool(API_MODEL.fullmatch(model))
            if TOO_WEAK.search(model):
                return self.send_json({"error": "model too weak for this game: pick a Flash or larger model"}, 400)
            if not ok_model:
                return self.send_json({"error": "unknown model"}, 400)
            eff = resolve_effort_choice(provider, model, data.get("effort"))
            save_settings(provider=provider, model=model, effort=eff)
            if "lastFallback" in data:  # the one last-resort model (user 2026-12-20); null resets to the default GLM flash
                lf = data.get("lastFallback") or {}
                p, m = lf.get("provider"), str(lf.get("model") or "")
                if p and (p not in PROVIDERS or p == "openrouter" or not is_provider_enabled(p)
                          or not API_MODEL.fullmatch(m) or TOO_WEAK.search(m)):
                    return self.send_json({"error": "unknown provider or model"}, 400)
                save_settings(lastFallback={"provider": p, "model": m, "effort": resolve_effort_choice(p, m, lf.get("effort") or "medium")} if p else None)
            return self.send_json({"ok": True, **settings(), "efforts": efforts_for_model(provider, model)})
        if path == "/api/claude/token" and data.get("remove"):
            if data.get("provider") not in PROVIDERS:
                return self.send_json({"error": "unknown provider"}, 400)
            save_token(data["provider"], None)
            return self.send_json({"ok": True})
        if path == "/api/claude/token":
            provider = data.get("provider", "claude-code")
            if data.get("sealed"):
                try:
                    tok = e2ee_decrypt(str(data["sealed"])).strip()
                except ValueError:
                    return self.send_json({"error": "Could not decrypt the key: reload the page and try again."}, 400)
            elif self.headers.get("cf-connecting-ip"):
                return self.send_json({"error": "Keys must be encrypted in the browser over the public URL: reload the page."}, 400)
            else:
                tok = str(data.get("token", "")).strip()
            if provider not in PROVIDERS or not re.fullmatch(r"[A-Za-z0-9_.\-]{20,400}", tok):
                return self.send_json({"error": "That does not look like a token or API key."}, 400)

            try:
                models = fetch_models(provider, tok)
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"{provider} rejected this key: HTTP {e.code}"}, 400)
            except (OSError, ValueError, KeyError) as e:
                return self.send_json({"error": f"Could not list {provider} models: {e}"}, 500)
            if not models:
                return self.send_json({"error": f"{provider} lists no usable models for this key."}, 400)
            if provider == "openrouter":  # read-only catalog key: listing the models is the whole test
                save_token(provider, tok)
                model_lists(refresh=True)
                return self.send_json({"ok": True, "tested": f"{len(models)} models"})
            # Test on the cheapest of the NEWEST models (the full list holds old ids the provider refuses for new keys,
            # e.g. Gemini "not available to new users"); try the next one if a model refuses, since listing already proved the key.
            cached = {}
            try:
                with open(MODELS_FILE) as f:
                    cached = json.load(f).get("openrouter") or {}
            except (OSError, ValueError):
                pass
            cat = native_catalog(provider, models if provider in ("deepinfra", "openrouter-play", "tokenme") else latest_only(models) or models, [] if provider_bypasses_openrouter(provider) else cached.get("catalog") or [])
            ids = [e["id"] for e in sorted(cat, key=lambda e: (e["weightedCost"] if e["weightedCost"] is not None else float("inf"), cheapest_rank(e["id"])))]
            effort = "low" if provider_bypasses_openrouter(provider) else None  # no effort: the test only proves the key
            out = err = ""
            for test_model in ids[:3]:
                use = {"provider": provider, "model": test_model, "effort": effort}
                try:
                    out, err = run_claude("Reply with just: ok", tok, timeout=25, use=use)
                except (OSError, subprocess.TimeoutExpired) as e:
                    out, err = "", str(e)
                if "ok" in out.lower() or re.search(r"HTTP 40[13]\b", err):  # a bad key fails on every model
                    break
            if "ok" not in out.lower():
                return self.send_json({"error": f"{provider} rejected this key: " + (out + err).strip()[-200:]}, 400)
            save_token(provider, tok)
            model_lists(refresh=True)
            return self.send_json({"ok": True, "tested": use["model"], "effort": use["effort"]})
        if path == "/api/claude/review":
            uses = [u for u in fallbacks() if token(u["provider"])]  # here: the thread does not know who is signed in
            uses.sort(key=lambda u: u["provider"] == "ollama")  # rewriting the notes from a whole game log is too long for Qwen on the Mac: last
            threading.Thread(target=review, args=(data, uses), daemon=True).start()
            return self.send_json({"ok": True})
        if path == "/api/history":
            rec = data.get("record")
            if not isinstance(rec, dict):
                return self.send_json({"error": "no record"}, 400)
            extra = {"model": f"{settings()['model']} {settings()['effort']}", "decisions": player.get("decisions", []), "usage": player.get("game")} if rec.get("mode") in ("claude", "cc") else {}
            return self.send_json({"id": match_history.save(rec, extra, access.current())})
        if path == "/api/sync":
            try:
                return self.send_json({"rev": match_history.kv_put(access.current().get("id"), data.get("items"))})
            except ValueError as e:
                return self.send_json({"error": str(e)}, 400)
        if path == "/api/telemetry":
            return self.send_json({"stored": match_history.add_events(data.get("events"))})
        if path == "/api/claude/newgame":
            with lock:
                new_game()
                player["note"] = ""
                player["decisions"] = []
            return self.send_json({"ok": True})
        if path == "/api/claude/memory":
            # A resumed game (other device) or a training undo puts back the AI's plan and note from that point.
            with lock:
                player["plan"] = str(data.get("plan") or "")[:800]
                player["note"] = str(data.get("note") or "")[:300]
                with open(AI_STATE, "w") as f:
                    json.dump(player, f, ensure_ascii=False)
            return self.send_json({"ok": True})
        if path == "/api/claude/job":
            return self.send_json(job_result(str(data.get("job", ""))) if re.fullmatch(r"[0-9a-f]{16}", str(data.get("job", ""))) else {"error": "bad job id"})
        if path == "/api/claude/skip":
            job = str(data.get("job") or "")
            if not re.fullmatch(r"[0-9a-f]{16}", job):
                return self.send_json({"error": "bad job id"}, 400)
            evt = _skip_events.get(job)
            if evt is not None:
                evt.set()
                return self.send_json({"ok": True})
            try:  # the job runs on the other pod: mark its shared job file, the ask() loop polls it
                p = os.path.join(JOBS_DIR, job + ".json")
                with open(p) as f:
                    d = json.load(f)
                if d.get("user") != access.current().get("id"):
                    return self.send_json({"error": "not your job"}, 403)
                if "result" in d:
                    return self.send_json({"ok": False, "why": "already answered"})
                d["skip"] = True
                with open(p + ".tmp", "w") as f:
                    json.dump(d, f)
                os.replace(p + ".tmp", p)
                return self.send_json({"ok": True})
            except OSError:
                return self.send_json({"error": "no such job"}, 404)
        if path == "/api/claude/ask":
            if data.get("kind") not in PROMPTS or data.get("kind") == "review":
                return self.send_json({"error": "unknown kind"}, 400)
            try:
                if data.get("async"):
                    return self.send_json({"job": start_job(data["kind"], data.get("payload"), data.get("state"))})
                return self.send_json(ask(data["kind"], data.get("payload"), data.get("state")))
            except Exception as e:
                traceback.print_exc()
                return self.send_json({"error": f"server bug: {type(e).__name__}: {e}"[:300]}, 500)
        self.send_json({"error": "not found"}, 404)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
    match_history.init()
    match_history.guess_players(access.listing()["users"])
    e2ee_public()
    # Graceful stop (blue-green deploy): on SIGTERM stop accepting at once, then wait for requests in flight,
    # AI calls included (90 s budget; async jobs up to 600 s, non-daemon threads), before exiting. systemd allows 660 s (TimeoutStopSec in deploy.sh).
    mark_orphaned_jobs()  # decisions that died with the previous process resolve at once, not after the 15-min poll budget
    ThreadingHTTPServer.daemon_threads = False
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=srv.shutdown).start())
    srv.serve_forever()

    mark_orphaned_jobs()