import sqlite3, json
db = sqlite3.connect("/home/hub/.config/ga-games/ga.sqlite3")
rec = json.loads(db.execute("SELECT record FROM games WHERE id=?", ("20261221-recovered-g3",)).fetchone()[0])
rec["model"] = "z-ai/glm-5.3-flash"
db.execute("UPDATE games SET record=?, model=? WHERE id=?", (json.dumps(rec, ensure_ascii=False), "z-ai/glm-5.3-flash", "20261221-recovered-g3"))
db.commit()
print("g3 model = z-ai/glm-5.3-flash")
for line in open("/home/hub/.config/ga-ai-audit.jsonl"):
    if '"t": "2026-12-21 00:' in line:
        d = json.loads(line)
        print("game1 audit:", d.get("t"), d.get("kind"), d.get("provider"), d.get("model"), "eff=" + str(d.get("effort")))
