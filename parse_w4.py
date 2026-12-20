import json, re
seen = set()
for line in open("/tmp/w4.txt"):
    ts = line[:19]
    kind = "move" if " move:" in line else ("action" if " action:" in line else "?")
    s = line.find("{")
    raw = line[s:].rstrip()
    fixed = raw if raw.endswith("}") else raw + '"}'
    try:
        obj = json.loads(fixed)
        note = (obj.get("note") or "")[:150].replace("\n", " ")
        prim = obj.get("primary") or obj.get("move")
        key = ts
        if key in seen:
            continue
        seen.add(key)
        print(ts, kind.ljust(7), json.dumps(prim, ensure_ascii=False)[:40] if kind == "move" else str(prim)[:40])
        print("      ", note)
    except Exception:
        print(ts, kind, "[trunc]", re.sub(r"\s+", " ", raw[:180]))
