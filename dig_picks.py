import sqlite3, json
db = sqlite3.connect("/home/hub/.config/ga-games/ga.sqlite3")
for pid, key, val in db.execute("SELECT pid, key, value FROM kv WHERE key LIKE \"ga-custom-pick%\" ORDER BY pid, key").fetchall():
    try:
        obj = json.loads(val)
        print(pid[:8], key, "->", json.dumps(obj, ensure_ascii=False)[:300])
    except Exception as e:
        print(pid[:8], key, "raw:", str(val)[:200])
print()
r = db.execute("SELECT value FROM kv WHERE key=\"ga-cc-pool-v1\" AND pid LIKE \"29ab%\"").fetchone()
if r:
    print("CC POOL (29ab):", r[0][:400])
r2 = db.execute("SELECT value FROM kv WHERE key=\"ga-cc-pool-v1\" AND pid LIKE \"c9b%\"").fetchone()
if r2:
    print("CC POOL (c9b):", r2[0][:400])
