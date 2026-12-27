"""Match history + UX telemetry in SQLite (~/.config/ga-games/ga.sqlite3).

games:  one row per finished game; `record` is the full JSON (both squads, cards
        used, final units, whole log, Claude's decisions) so Claude can read past
        games to tune its play, and the HISTORY screen can show a battle report
        and start a rematch.
events: UX telemetry (button presses, think time, screens), batched by the page.
kv:     per-account copies of the browser's saved teams (sync.js), so they follow the player to any device.
Plain SQL with TEXT/INTEGER columns only, so the schema runs as-is on Cloudflare D1.
Older JSON files in ~/.config/ga-games/ (VS CLAUDE review archive) are imported once.

CLI for reading on the Pi:
  python3 match_history.py list | show <id> | events [<game id>]
"""
import json, os, re, sqlite3, sys, threading, time

GAMES_DIR = os.path.expanduser("~/.config/ga-games")
DB_FILE = os.path.join(GAMES_DIR, "ga.sqlite3")
SCHEMA = """
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, saved TEXT NOT NULL, mode TEXT, ai_mode TEXT, model TEXT,
  scenario TEXT, winner TEXT, fed_name TEXT, zeon_name TEXT, fed_player TEXT, zeon_player TEXT,
  fed_vp INTEGER, zeon_vp INTEGER, record TEXT NOT NULL, pid TEXT, player_name TEXT);
CREATE INDEX IF NOT EXISTS games_saved ON games(saved);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, game_id TEXT, at INTEGER NOT NULL,
  kind TEXT NOT NULL, label TEXT, ms INTEGER, data TEXT);
CREATE INDEX IF NOT EXISTS events_session ON events(session, at);
CREATE TABLE IF NOT EXISTS kv (
  pid TEXT NOT NULL, key TEXT NOT NULL, value TEXT, rev INTEGER NOT NULL, PRIMARY KEY(pid, key));
CREATE TABLE IF NOT EXISTS prefs (
  pid TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(pid, key));
"""
_lock = threading.Lock()


def db():
    os.makedirs(GAMES_DIR, exist_ok=True)
    con = sqlite3.connect(DB_FILE, timeout=10)
    con.row_factory = sqlite3.Row
    return con


def init():
    with _lock, db() as con:
        con.executescript(SCHEMA)
        cols = {r[1] for r in con.execute("PRAGMA table_info(games)")}
        for c in ("pid", "player_name"):  # who played: added 2026-12-18, older games have none
            if c not in cols:
                con.execute(f"ALTER TABLE games ADD COLUMN {c} TEXT")
        for name in sorted(os.listdir(GAMES_DIR)):
            if not name.endswith(".json"):
                continue
            gid = name[:-5]
            try:
                with open(os.path.join(GAMES_DIR, name)) as f:
                    data = json.load(f)
            except (OSError, ValueError):
                continue
            r = data.get("result") or {}
            saved = f"{gid[:4]}-{gid[4:6]}-{gid[6:8]} {gid[9:11]}:{gid[11:13]}:{gid[13:15]}"
            data.update(legacy=True, id=gid, saved=saved, mode="claude")
            con.execute("INSERT OR IGNORE INTO games(id,saved,mode,scenario,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp,record) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                        (gid, saved, "claude", r.get("map"), r.get("humanSquad"), r.get("claudeSquad"), "human", "claude", r.get("humanVP"), r.get("claudeVP"), json.dumps(data, ensure_ascii=False)))


def save(record, extra, who=None):
    """Stores a finished game and returns its id. extra: server-side facts (decisions, model). who: the signed-in player {id, name}."""
    who = who or {}
    gid = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
    data = {**record, **extra, "v": 2, "id": gid, "saved": time.strftime("%Y-%m-%d %H:%M:%S")}
    sides, vp = data.get("sides") or {}, data.get("vp") or {}
    side = lambda s, k: (sides.get(s) or {}).get(k)
    with _lock, db() as con:
        con.execute("INSERT INTO games(id,saved,mode,ai_mode,model,scenario,winner,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp,record,pid,player_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (gid, data["saved"], data.get("mode"), data.get("aiMode"), data.get("model"), data.get("scenarioName"), data.get("winner"),
                     side("fed", "name"), side("zeon", "name"), side("fed", "player"), side("zeon", "player"), vp.get("fed"), vp.get("zeon"),
                     json.dumps(data, ensure_ascii=False), who.get("id"), who.get("name")))
        if data.get("session"):  # tie this game's telemetry to it
            con.execute("UPDATE events SET game_id=? WHERE session=? AND game_id IS NULL", (gid, data["session"]))
    return gid


def typical_game_tokens(n=30):
    """Median (input, output) tokens of the last n AI games that logged usage, in millions; None with fewer than 3 such games."""
    with db() as con:
        rows = con.execute("SELECT coalesce(json_extract(record,'$.usage.input'),0)+coalesce(json_extract(record,'$.usage.cacheWrite'),0)+coalesce(json_extract(record,'$.usage.cacheRead'),0), "
                           "json_extract(record,'$.usage.output') FROM games WHERE json_extract(record,'$.usage.output') > 0 ORDER BY saved DESC LIMIT ?", (n,)).fetchall()
    if len(rows) < 3:
        return None
    med = lambda xs: sorted(xs)[len(xs) // 2] / 1e6
    return med([r[0] for r in rows]), med([r[1] for r in rows])


def get(gid):
    with db() as con:
        row = con.execute("SELECT record FROM games WHERE id=?", (str(gid),)).fetchone()
    return json.loads(row["record"]) if row else None


def _teams(value):
    """Every saved team in one synced kv value (slots, drafts, picks, presets): yields (name, set of unit ids)."""
    try:
        stack = [json.loads(value)]
    except (TypeError, ValueError):
        return
    while stack:
        x = stack.pop()
        if isinstance(x, dict):
            if isinstance(x.get("units"), list):
                yield str(x.get("name") or ""), {u for u in x["units"] if isinstance(u, str)}
            stack.extend(x.values())
        elif isinstance(x, list):
            stack.extend(x)


def guess_players(users):
    """Games saved before who-played was stored (2026-12-18). users: access.listing()["users"].
    Before the first friend joined, every game was the owner's (user, 2026-12-18). After that, a game goes to
    the one player whose synced teams hold its human side's squad (same units, or a 4/12 pool containing them;
    legacy games: same team name). Ambiguous games stay unknown. Returns how many were filled."""
    names = {u["id"]: u["name"] for u in users}
    owner = next((u["id"] for u in users if u.get("role") == "owner"), None)
    first_guest = min((u.get("created") or "" for u in users if u.get("role") != "owner"), default="9999")
    with db() as con:
        owned = {}
        for r in con.execute("SELECT pid,value FROM kv WHERE value IS NOT NULL AND key NOT IN ('ga-volume-v1','ga-play-v1','ga-ai-style-v1','ga-language','ga-drill-v1','ga-save-v1','ga-train-v1','ga-replay-v1','ga-save-v1:1','ga-train-v1:1','ga-replay-v1:1','ga-save-v1:2','ga-train-v1:2','ga-replay-v1:2')"):
            owned.setdefault(r["pid"], []).extend(_teams(r["value"]))
        rows = con.execute("SELECT id,saved,record FROM games WHERE pid IS NULL").fetchall()
    done = []
    for r in rows:
        if owner and r["saved"] < first_guest:
            done.append((owner, names[owner], r["id"]))
            continue
        g = json.loads(r["record"])
        if g.get("legacy"):
            name = (g.get("result") or {}).get("humanSquad") or ""
            fits = lambda tn, tu: bool(name) and name == tn
        else:
            squads = [set(x.get("units") or []) for x in (g.get("sides") or {}).values() if x.get("player") == "human"]
            fits = lambda tn, tu: any(us and us <= tu for us in squads)
        who = {pid for pid, teams in owned.items() if pid in names and any(fits(tn, tu) for tn, tu in teams)}
        if len(who) == 1:
            pid = who.pop()
            done.append((pid, names[pid], r["id"]))
    with _lock, db() as con:
        con.executemany("UPDATE games SET pid=?, player_name=? WHERE id=? AND pid IS NULL", done)
    return len(done)


def listing(limit=200, me=None):
    """Everyone's games, newest first. me: the viewer's player id, so their own games get mine=True (pids stay on the server)."""
    with db() as con:
        rows = con.execute("SELECT id,saved,mode,ai_mode,model,scenario,winner,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp,pid,player_name, "
                           "json_extract(record,'$.usage.total') AS tokens, json_extract(record,'$.usage.cost') AS cost, json_extract(record,'$.training') AS training, json_extract(record,'$.recovered') AS recovered, "
                           "json_extract(record,'$.sides.fed.units') AS fed_units, json_extract(record,'$.sides.zeon.units') AS zeon_units, "
                           "json_extract(record,'$.sides.fed.deck') AS fed_deck, json_extract(record,'$.sides.zeon.deck') AS zeon_deck FROM games ORDER BY saved DESC LIMIT ?", (limit,)).fetchall()
    def jlist(x):
        try: return json.loads(x) if x else []
        except ValueError: return []
    return [{"id": r["id"], "playerName": r["player_name"], "tokens": r["tokens"], "cost": r["cost"], "mine": bool(me) and r["pid"] == me, "saved": r["saved"], "mode": r["mode"], "aiMode": r["ai_mode"], "model": r["model"], "scenarioName": r["scenario"], "winner": r["winner"], "training": bool(r["training"]), "recovered": bool(r["recovered"]),
             "vp": {"fed": r["fed_vp"], "zeon": r["zeon_vp"]},
             "sides": {"fed": {"name": r["fed_name"], "player": r["fed_player"], "units": jlist(r["fed_units"]), "deck": jlist(r["fed_deck"])}, "zeon": {"name": r["zeon_name"], "player": r["zeon_player"], "units": jlist(r["zeon_units"]), "deck": jlist(r["zeon_deck"])}}} for r in rows]


def add_events(events, limit=500):
    """Telemetry batch from the page: [{session, at, kind, label, ms, data}]. Returns rows stored."""
    rows = []
    for e in (events or [])[:limit]:
        if not isinstance(e, dict) or not e.get("kind"):
            continue
        data = e.get("data")
        rows.append((str(e.get("session") or "")[:40], int(e.get("at") or time.time() * 1000), str(e["kind"])[:40], str(e.get("label") or "")[:120] or None,
                     int(e["ms"]) if isinstance(e.get("ms"), (int, float)) else None, json.dumps(data, ensure_ascii=False)[:2000] if data is not None else None))
    with _lock, db() as con:
        con.executemany("INSERT INTO events(session,at,kind,label,ms,data) VALUES(?,?,?,?,?,?)", rows)
    return len(rows)


# Only these browser keys follow the account: the 5 team slots, their drafts, 3/9 picks, the Challenger Cup pool.
# Must match SYNCED in sync.js: teams, picks and the player's settings.
KV_KEY = re.compile(r"ga-custom-(slot|draft)-v1:[0-4]|ga-custom-pick-v1:(cc-(p[12]-)?)?[0-4]|ga-cc-pool-v1|ga-volume-v1|ga-play-v1|ga-ai-style-v1|ga-language|ga-pick-presets-v1|ga-drill-v1|ga-save-v1|ga-train-v1|ga-replay-v1|ga-(save|train|replay)-v1:[12]")


def kv_get(pid, since=0):
    """{rev, items: {key: value or None (deleted)}} changed after `since` for this account."""
    with db() as con:
        rows = con.execute("SELECT key,value,rev FROM kv WHERE pid=? AND rev>?", (pid, int(since))).fetchall()
        rev = con.execute("SELECT COALESCE(MAX(rev),0) FROM kv WHERE pid=?", (pid,)).fetchone()[0]
    return {"rev": rev, "items": {r["key"]: r["value"] for r in rows}}


def kv_put(pid, items):
    """items: {key: str or None}. Bad keys/values raise ValueError before anything is written. Returns the new rev."""
    if not pid or not isinstance(items, dict) or not 0 < len(items) <= 25:
        raise ValueError("bad items")
    for k, v in items.items():
        if not KV_KEY.fullmatch(k) or not (v is None or (isinstance(v, str) and len(v) <= 600_000)):
            raise ValueError(f"bad item {k[:40]}")
    with _lock, db() as con:
        rev = con.execute("SELECT COALESCE(MAX(rev),0) FROM kv WHERE pid=?", (pid,)).fetchone()[0] + 1
        con.executemany("INSERT OR REPLACE INTO kv VALUES(?,?,?,?)", [(pid, k, v, rev) for k, v in items.items()])
    return rev


# Server-side per-player settings (not synced to the browser): one store for both blue-green pods.
def pref_get(pid, key):
    try:
        with db() as con:
            row = con.execute("SELECT value FROM prefs WHERE pid=? AND key=?", (str(pid), key)).fetchone()
    except sqlite3.OperationalError:  # no table before init() (tests): nothing saved
        return None
    return json.loads(row["value"]) if row else None


def pref_set(pid, key, value):
    with _lock, db() as con:
        con.execute("INSERT OR REPLACE INTO prefs VALUES(?,?,?)", (str(pid), key, json.dumps(value)))


if __name__ == "__main__":
    if sys.argv[1:2] == ["test"]:  # self-check in a temp dir
        import tempfile
        GAMES_DIR = tempfile.mkdtemp(); DB_FILE = os.path.join(GAMES_DIR, "t.sqlite3")
        with open(os.path.join(GAMES_DIR, "20261215-101010.json"), "w") as f:
            json.dump({"result": {"claudeVP": 7, "humanVP": 9, "map": "Azure Fang"}, "log": ["x"]}, f)
        init(); init()
        assert add_events([{"session": "s1", "kind": "click", "label": "Attack", "ms": 1200}, {"bad": 1}]) == 1
        a = save({"mode": "ai", "session": "s1", "vp": {"fed": 5, "zeon": 3}, "sides": {"fed": {"name": "A", "player": "human"}}}, {"model": None}, {"id": "p1", "name": "Ami"})
        assert get(a)["vp"]["fed"] == 5 and get("nope") is None
        ls = listing()
        assert [g["id"] for g in ls] == [a, "20261215-101010"] and ls[1]["vp"]["zeon"] == 7
        u = save({"mode": "claude"}, {"usage": {"total": 1234, "cost": 0.05}})
        assert listing()[0]["tokens"] == 1234 and listing()[0]["cost"] == 0.05 and listing()[1]["tokens"] is None
        with db() as con:
            con.execute("DELETE FROM games WHERE id=?", (u,))
        assert typical_game_tokens() is None  # too few games with usage: caller falls back
        for i in range(3):
            time.sleep(.002); save({"mode": "claude"}, {"usage": {"input": 100000 * (i + 1), "cacheRead": 50000, "output": 20000 * (i + 1)}})
        assert typical_game_tokens() == (.25, .04), typical_game_tokens()
        with db() as con:
            con.execute("DELETE FROM games WHERE json_extract(record,'$.usage.output') > 0")
        ls = listing()
        assert ls[0]["playerName"] == "Ami" and not ls[0]["mine"] and listing(me="p1")[0]["mine"] and not listing(me="p1")[1]["mine"]
        with db() as con:
            assert con.execute("SELECT game_id FROM events").fetchone()[0] == a
        legacy_side = lambda n, us: {"mode": "ai", "sides": {"fed": {"name": n, "player": "human", "units": us}, "zeon": {"name": "B", "player": "bot", "units": ["x"]}}}
        old1 = save(legacy_side("Mine", ["a", "b", "c"]), {}); old2 = save(legacy_side("Same", ["a", "b"]), {}); old3 = save(legacy_side("Q", ["z"]), {})
        kv_put("g1", {"ga-custom-slot-v1:1": json.dumps({"name": "Pool", "units": ["a", "b", "c", "d"], "deck": []})})
        kv_put("g2", {"ga-pick-presets-v1": json.dumps({"k": [{"name": "Other", "units": ["a", "b", "e"]}]})})
        users = [{"id": "g1", "name": "Gee", "role": "guest", "created": "2000-01-01 00:00"}, {"id": "g2", "name": "Two", "role": "guest", "created": "2001-01-01 00:00"}]
        assert guess_players(users) == 1  # old2 fits both players' teams: stays unknown
        names = {g["id"]: g["playerName"] for g in listing()}
        assert names[old1] == "Gee" and names[old2] is None and names[old3] is None and names["20261215-101010"] is None
        assert guess_players(users + [{"id": "o", "name": "Own", "role": "owner", "created": "1999-01-01 00:00"}]) == 0
        users[0]["created"] = users[1]["created"] = "2026-12-15 12:00"  # first friend joined after the legacy game: that one is the owner's
        assert guess_players(users + [{"id": "o", "name": "Own", "role": "owner", "created": "1999-01-01 00:00"}]) == 1
        assert {g["id"]: g["playerName"] for g in listing()}["20261215-101010"] == "Own"
        assert kv_put("p1", {"ga-custom-slot-v1:0": '{"name":"A"}', "ga-cc-pool-v1": "{}"}) == 1
        assert kv_put("p1", {"ga-custom-slot-v1:0": None}) == 2 and kv_put("p2", {"ga-custom-pick-v1:cc-3": "x"}) == 1
        assert kv_get("p1") == {"rev": 2, "items": {"ga-custom-slot-v1:0": None, "ga-cc-pool-v1": "{}"}}
        assert kv_get("p1", 1) == {"rev": 2, "items": {"ga-custom-slot-v1:0": None}} and kv_get("p3")["rev"] == 0
        assert kv_put("p2", {"ga-language": "en", "ga-volume-v1": "{}", "ga-pick-presets-v1": "{}", "ga-custom-pick-v1:cc-p1-2": "x"}) == 2
        for bad in ({"ga-secret": "th"}, {"ga-custom-slot-v1:5": "x"}, {"ga-custom-slot-v1:0": 3}, {}):
            try:
                kv_put("p1", bad); assert False, bad
            except ValueError:
                pass
        print("match_history ok")
    elif sys.argv[1:2] == ["list"]:
        for g in listing():
            print(g["id"], g["mode"], g["scenarioName"], g["sides"]["fed"]["name"], g["vp"]["fed"], "-", g["vp"]["zeon"], g["sides"]["zeon"]["name"])
    elif sys.argv[1:2] == ["show"]:
        print(json.dumps(get(sys.argv[2]), ensure_ascii=False, indent=1))
    elif sys.argv[1:2] == ["events"]:
        with db() as con:
            q = "SELECT * FROM events" + (" WHERE game_id=?" if sys.argv[2:] else "") + " ORDER BY id"
            for r in con.execute(q, sys.argv[2:3]):
                print(json.dumps(dict(r), ensure_ascii=False))
    else:
        print(__doc__)
