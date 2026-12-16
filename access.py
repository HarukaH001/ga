#!/usr/bin/env python3
"""Friends-only access: short single-use invite links, then a named session cookie.

Store: ~/.config/ga-access.json (GA_ACCESS_FILE), mode 600. Only sha256 hashes of tokens are kept.
Roles: owner (everything) and guest (plays; VS CLAUDE locked to GUEST model/effort).
First owner login, on the Pi:  python3 access.py owner   -> prints a one-time link path /i/<code>
More devices for the same person: a 10-minute device link (/i/<code>, no name asked), made from a
logged-in device ("Add device") or by the owner for any player. One person = one pid, many sessions.
"""
import hashlib, json, os, secrets, sys, threading, time
from http.cookies import SimpleCookie

STORE = os.path.expanduser(os.environ.get("GA_ACCESS_FILE", "~/.config/ga-access.json"))
COOKIE = "ga_session"
COOKIE_AGE = 400 * 86400  # browsers cap Max-Age at 400 days; the cookie is re-sent on each page load
INVITE_AGE = 7 * 86400
DEVICE_AGE = 600
GUEST = {"model": "haiku", "effort": "medium"}
_lock = threading.Lock()
_who = threading.local()  # the user of the request this thread is serving


def _h(tok):
    return hashlib.sha256(tok.encode()).hexdigest()


def _load():
    try:
        with open(STORE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"invites": {}, "users": {}}


def _save(d):
    os.makedirs(os.path.dirname(STORE), exist_ok=True)
    tmp = STORE + ".tmp"
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(tmp, STORE)


def _pid(sha, rec):
    return rec.get("pid") or sha[:12]  # sessions made before device links have no pid


def _person(d, pid):
    return next((v for k, v in d["users"].items() if _pid(k, v) == pid), None)


def invite(role="guest", pid=None):
    """A new single-use code (8 chars, ~48 bits: enough for a one-use link that expires).
    With pid it is a device link for that person (10 minutes), else a new-player invite (7 days)."""
    code = secrets.token_urlsafe(6)
    with _lock:
        d = _load()
        now = time.time()
        d["invites"] = {k: v for k, v in d["invites"].items() if v["expires"] > now}
        if pid:
            p = _person(d, pid)
            if not p:
                return None
            d["invites"][_h(code)] = {"role": p["role"], "pid": pid, "expires": now + DEVICE_AGE}
        else:
            d["invites"][_h(code)] = {"role": role, "expires": now + INVITE_AGE}
        _save(d)
    return code


def invite_info(code):
    """None if the code is unknown or expired, else {"name": <person's name or None for a new player>}."""
    d = _load()
    inv = d["invites"].get(_h(code))
    if not inv or inv["expires"] <= time.time():
        return None
    p = inv.get("pid") and _person(d, inv["pid"])
    if inv.get("pid") and not p:
        return None
    return {"name": p["name"] if p else None}


def accept(code, name):
    """Use up the invite and return a session token, or None. A device link ignores name."""
    name = " ".join(str(name).split())[:30]
    with _lock:
        d = _load()
        inv = d["invites"].get(_h(code))
        if not inv or inv["expires"] <= time.time():
            return None
        sess = secrets.token_urlsafe(32)
        if inv.get("pid"):
            p = _person(d, inv["pid"])
            if not p:
                return None
            rec = {"name": p["name"], "role": p["role"], "pid": inv["pid"]}
        elif name:
            rec = {"name": name, "role": inv["role"], "pid": _h(sess)[:12]}
        else:
            return None
        del d["invites"][_h(code)]
        d["users"][_h(sess)] = {**rec, "created": time.strftime("%Y-%m-%d %H:%M")}
        _save(d)
    return sess


def lookup(cookie_header):
    """The user dict for a Cookie header ({id, name, role, token}), or None."""
    try:
        c = SimpleCookie(cookie_header or "")
    except Exception:
        return None
    tok = c.get(COOKIE)
    if not tok:
        return None
    sha = _h(tok.value)
    u = _load()["users"].get(sha)
    return u and {"id": _pid(sha, u), "name": u["name"], "role": u["role"], "token": tok.value}


def listing():
    d = _load()
    now = time.time()
    people = {}
    for k, v in d["users"].items():
        p = people.setdefault(_pid(k, v), {"id": _pid(k, v), "name": v["name"], "role": v["role"], "created": v["created"], "devices": 0})
        p["devices"] += 1
    return {"users": list(people.values()),
            "pendingInvites": sum(v["expires"] > now for v in d["invites"].values())}


def revoke(uid):
    """Remove a guest (all their devices) by id; owners can't be removed from the app."""
    with _lock:
        d = _load()
        keys = [k for k, v in d["users"].items() if uid and _pid(k, v) == uid and v["role"] == "guest"]
        for k in keys:
            del d["users"][k]
        _save(d)
    return len(keys)


def set_current(user):
    _who.user = user


def current():
    return getattr(_who, "user", None) or {}


if __name__ == "__main__":
    if sys.argv[1:] != ["owner"]:
        sys.exit("usage: python3 access.py owner")
    base = os.environ.get("GA_PUBLIC_URL", "http://<this-pi>:8090").rstrip("/")
    print(f"Owner login, one use, 7 days: {base}/i/{invite('owner')}")
