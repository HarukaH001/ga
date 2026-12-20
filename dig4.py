import sqlite3, datetime
db = sqlite3.connect("/home/hub/.config/ga-games/ga.sqlite3")
def t(ms):
    try: return datetime.datetime.utcfromtimestamp(ms/1000).strftime("%m-%d %H:%M:%S")
    except Exception: return str(ms)
rows = db.execute("SELECT at, kind, label FROM events WHERE session=? AND at > ? ORDER BY at", ("gfbj4esomxw4myiq", 1797791695000)).fetchall()
print("gfbj4 events after 18:34:55 UTC:", len(rows))
for r in rows[:12]:
    print(t(r[0]), r[1].ljust(12), str(r[2])[:44])
