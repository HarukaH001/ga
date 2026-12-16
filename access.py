#!/usr/bin/env python3
"""Friends-only access: short single-use invite links, then a named session cookie.

Store: ~/.config/ga-access.json (GA_ACCESS_FILE), mode 600. Only sha256 hashes of tokens are kept.
Roles: owner (everything) and guest (plays; VS CLAUDE locked to GUEST model/effort).
First owner login, on the Pi:  python3 access.py owner   -> prints a one-time link path /i/<code>
"""
import hashlib, json, os, secrets, sys, threading, time
from http.cookies import SimpleCookie

STORE = os.path.expanduser(os.environ.get("GA_ACCESS_FILE", "~/.config/ga-access.json"))
COOKIE = "ga_session"
COOKIE_AGE = 400 * 86400  # browsers cap Max-Age at 400 days; the cookie is re-sent on each page load
INVITE_AGE = 7 * 86400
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


def invite(role="guest"):
    """A new single-use code (8 chars, ~48 bits: enough for a 7-day, one-use link)."""
    code = secrets.token_urlsafe(6)
    with _lock:
        d = _load()
        now = time.time()
        d["invites"] = {k: v for k, v in d["invites"].items() if v["expires"] > now}
        d["invites"][_h(code)] = {"role": role, "expires": now + INVITE_AGE}
        _save(d)
    return code


def invite_ok(code):
    inv = _load()["invites"].get(_h(code))
    return bool(inv and inv["expires"] > time.time())


def accept(code, name):
    """Use up the invite and return a session token, or None."""
    name = " ".join(str(name).split())[:30]
    if not name:
        return None
    with _lock:
        d = _load()
        inv = d["invites"].pop(_h(code), None)
        if not inv or inv["expires"] <= time.time():
            return None
        sess = secrets.token_urlsafe(32)
        d["users"][_h(sess)] = {"name": name, "role": inv["role"], "created": time.strftime("%Y-%m-%d %H:%M")}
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
    return u and {"id": sha[:12], "name": u["name"], "role": u["role"], "token": tok.value}


def listing():
    d = _load()
    now = time.time()
    return {"users": [{"id": k[:12], **v} for k, v in d["users"].items()],
            "pendingInvites": sum(v["expires"] > now for v in d["invites"].values())}


def revoke(uid):
    """Remove a guest by id; owners can't be removed from the app."""
    with _lock:
        d = _load()
        keys = [k for k, v in d["users"].items() if uid and k.startswith(uid) and v["role"] == "guest"]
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
