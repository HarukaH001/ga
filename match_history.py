"""Match history + UX telemetry in SQLite (~/.config/ga-games/ga.sqlite3).

games:  one row per finished game; `record` is the full JSON (both squads, cards
        used, final units, whole log, Claude's decisions) so Claude can read past
        games to tune its play, and the HISTORY screen can show a battle report
        and start a rematch.
events: UX telemetry (button presses, think time, screens), batched by the page.
Plain SQL with TEXT/INTEGER columns only, so the schema runs as-is on Cloudflare D1.
Older JSON files in ~/.config/ga-games/ (VS CLAUDE review archive) are imported once.

CLI for reading on the Pi:
  python3 match_history.py list | show <id> | events [<game id>]
"""
import json, os, sqlite3, sys, threading, time

GAMES_DIR = os.path.expanduser("~/.config/ga-games")
DB_FILE = os.path.join(GAMES_DIR, "ga.sqlite3")
SCHEMA = """
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, saved TEXT NOT NULL, mode TEXT, ai_mode TEXT, model TEXT,
  scenario TEXT, winner TEXT, fed_name TEXT, zeon_name TEXT, fed_player TEXT, zeon_player TEXT,
  fed_vp INTEGER, zeon_vp INTEGER, record TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS games_saved ON games(saved);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, game_id TEXT, at INTEGER NOT NULL,
  kind TEXT NOT NULL, label TEXT, ms INTEGER, data TEXT);
CREATE INDEX IF NOT EXISTS events_session ON events(session, at);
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


def save(record, extra):
    """Stores a finished game and returns its id. extra: server-side facts (decisions, model)."""
    gid = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
    data = {**record, **extra, "v": 2, "id": gid, "saved": time.strftime("%Y-%m-%d %H:%M:%S")}
    sides, vp = data.get("sides") or {}, data.get("vp") or {}
    side = lambda s, k: (sides.get(s) or {}).get(k)
    with _lock, db() as con:
        con.execute("INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (gid, data["saved"], data.get("mode"), data.get("aiMode"), data.get("model"), data.get("scenarioName"), data.get("winner"),
                     side("fed", "name"), side("zeon", "name"), side("fed", "player"), side("zeon", "player"), vp.get("fed"), vp.get("zeon"),
                     json.dumps(data, ensure_ascii=False)))
        if data.get("session"):  # tie this game's telemetry to it
            con.execute("UPDATE events SET game_id=? WHERE session=? AND game_id IS NULL", (gid, data["session"]))
    return gid


def get(gid):
    with db() as con:
        row = con.execute("SELECT record FROM games WHERE id=?", (str(gid),)).fetchone()
    return json.loads(row["record"]) if row else None


def listing(limit=200):
    with db() as con:
        rows = con.execute("SELECT id,saved,mode,ai_mode,model,scenario,winner,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp FROM games ORDER BY saved DESC LIMIT ?", (limit,)).fetchall()
    return [{"id": r["id"], "saved": r["saved"], "mode": r["mode"], "aiMode": r["ai_mode"], "model": r["model"], "scenarioName": r["scenario"], "winner": r["winner"],
             "vp": {"fed": r["fed_vp"], "zeon": r["zeon_vp"]},
             "sides": {"fed": {"name": r["fed_name"], "player": r["fed_player"]}, "zeon": {"name": r["zeon_name"], "player": r["zeon_player"]}}} for r in rows]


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


if __name__ == "__main__":
    if sys.argv[1:2] == ["test"]:  # self-check in a temp dir
        import tempfile
        GAMES_DIR = tempfile.mkdtemp(); DB_FILE = os.path.join(GAMES_DIR, "t.sqlite3")
        with open(os.path.join(GAMES_DIR, "20261215-101010.json"), "w") as f:
            json.dump({"result": {"claudeVP": 7, "humanVP": 9, "map": "Azure Fang"}, "log": ["x"]}, f)
        init(); init()
        assert add_events([{"session": "s1", "kind": "click", "label": "Attack", "ms": 1200}, {"bad": 1}]) == 1
        a = save({"mode": "ai", "session": "s1", "vp": {"fed": 5, "zeon": 3}, "sides": {"fed": {"name": "A", "player": "human"}}}, {"model": None})
        assert get(a)["vp"]["fed"] == 5 and get("nope") is None
        ls = listing()
        assert [g["id"] for g in ls] == [a, "20261215-101010"] and ls[1]["vp"]["zeon"] == 7
        with db() as con:
            assert con.execute("SELECT game_id FROM events").fetchone()[0] == a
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
