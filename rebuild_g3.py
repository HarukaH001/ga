import sqlite3, json, re, datetime
db = sqlite3.connect("/home/hub/.config/ga-games/ga.sqlite3")

# FULL game 3 rebuild: everything the telemetry + AI log actually captured.
# The real window per telemetry: 18:20:55 UTC (game_start) -> 19:00:06 UTC (the empty save
# posted when the match ended = 02:00:06 +07). The last DECISION logged: 01:36:38.
# The user says the final score was ~90+ vs ~20.

rows = db.execute("SELECT at, kind, label FROM events WHERE session=\"gfbj4esomxw4myiq\" AND at BETWEEN 1797790855000 AND 1797793206000 ORDER BY at").fetchall()
def t(ms):
    import datetime
    try: return datetime.datetime.utcfromtimestamp(ms/1000).strftime("%H:%M:%S")
    except Exception: return str(ms)

log_lines = []
for at, kind, label in rows:
    if kind == "activation":
        log_lines.append(f"Activation: {label}")
    elif kind == "click":
        log_lines.append(f"[{t(at)}] click: {label[:80]}")
    elif kind == "hex":
        log_lines.append(f"[{t(at)}] hex: {label}")
    elif kind == "phase":
        log_lines.append(f"--- {label} ---")

# the AI decisions for this match: 01:21:00 squad -> 01:36:38 (the last one logged)
ai_lines = []
for line in open("/home/hub/.config/ga-claude-decisions.log"):
    m = re.match(r"2026-12-21 (01:2[1-9]|01:3[0-6]):\d\d (\w+): ", line)
    if m:
        ts, kind = m.group(1), m.group(2)
        s = line.find("{")
        try:
            obj = json.loads(line[s:line.rfind("}")+1])
        except Exception:
            obj = None
        head = ""
        if kind == "move" and obj:
            head = str(obj.get("primary") or obj.get("move") or "")[:60]
        elif kind == "action" and obj:
            head = str(obj.get("primary") or "")[:60]
        elif obj and obj.get("pool"):
            head = "pool " + str((obj.get("pool") or {}).get("name"))
        elif obj and obj.get("pick"):
            head = "pick " + json.dumps((obj.get("pick") or {}).get("squad", {}).get("units") or (obj.get("pick") or {}).get("units") or [])[:60]
        elif obj and obj.get("squad"):
            head = "squad " + str((obj.get("squad") or {}).get("name"))
        ai_lines.append(f"[{ts}] AI {kind}: {head}")

# interleave: telemetry clicks carry [HH:MM:SS]; AI decisions carry their own timestamps — merge by time
import datetime as dt
def key(s):
    m = re.search(r"\[(\d\d):(\d\d):(\d\d)\]|^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)", s)
    if not m: return None
    if m.group(1):
        return int(m.group(1))*3600 + int(m.group(2))*60 + int(m.group(3))
    hh, mm, ss = m.group(5).split(":")
    return int(hh)*3600 + int(mm)*60 + int(ss)
stampeds = [(key(s), s) for s in log_lines if key(s) is not None]
ais = [(key(s), s) for s in ai_lines if key(s) is not None]
merged = sorted(stampeds + ais, key=lambda x: x[0])
final = [s for _, s in merged]

record = {
    "mode": "ai", "aiMode": "normal",
    "scenario": "shattered-vortex", "scenarioName": "Shattered Vortex",
    "winner": None, "recovered": True, "finished": True,
    "scoreNote": "จบเกมจริง 02:00 คะแนนราว 90+ ต่อ ~20 (ระบุโดยผู้เล่น) — ระบบไม่ได้เก็บคะแนนไว้เพราะบันทึกพัง",
    "recoverNote": "Game 3 (Chars Blitz vs AI, 01:20-02:00) — finished, but the save posted an empty shell. Rebuilt from telemetry + the AI decision log; the AI-side entries are interleaved by their own timestamps.",
    "log": final,
    "telemetryEvents": len(rows),
    "aiDecisions": len(ai_lines),
}
b = json.dumps(record, ensure_ascii=False)
db.execute("UPDATE games SET record=? WHERE id=?", (b, "20261221-recovered-g3"))
db.commit()
print("game 3 rebuilt: telemetry", len(rows), "+ AI", len(ai_lines), "-> merged log", len(final), "| bytes", len(b))
