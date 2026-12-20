import json
for line in open("/tmp/alldec.txt"):
    ts = line[:19]
    kind = line[20:].split(":")[0]
    s = line.find("{")
    raw = line[s:].rstrip()
    try:
        obj = json.loads(raw[:raw.rfind("}") + 1])
        prim = str(obj.get("primary") or "")
        nxt = obj.get("next") or {}
        nprim = str(nxt.get("primary") or "")
        if "Twin" in nprim or "A0" in nprim:
            print(ts, kind.ljust(7), "next.primary:", nprim[:80])
            print("     next.note:", (nxt.get("note") or "")[:110].replace("\n", " "))
    except Exception:
        pass
