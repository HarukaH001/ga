#!/usr/bin/env python3
"""Friends-only access: short single-use invite links, then a named session cookie.

Store: ~/.config/ga-access.json (GA_ACCESS_FILE), mode 600. Only sha256 hashes of tokens are kept.
Roles: owner (everything) and guest (plays; VS CLAUDE locked to GUEST model/effort).
First owner login, on the Pi:  python3 access.py owner   -> prints a one-time link path /i/<code>
More devices for the same person: a 10-minute device link (/i/<code>, no name asked), made from a
logged-in device ("Add device") or by the owner for any player. One person = one pid, many sessions.
Google sign-in (when GA_GOOGLE_CLIENT_ID is set): accept an invite with Google, or link Google once,
then /login signs that person in on any device. Only invited/linked Google accounts get in.
GA_OWNER_EMAIL (Pi env): the only owner is whoever signs in with that Google account (/login works for it
with no invite); every other session is a guest, and owner invite links are refused.
"""
import hashlib, json, os, secrets, sys, threading, time, urllib.request
from urllib.parse import urlencode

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
            data = json.load(f)
            if not isinstance(data, dict):
                return {"invites": {}, "users": {}}
            data.setdefault("invites", {})
            data.setdefault("users", {})
            return data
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


def owner_email():
    return os.environ.get("GA_OWNER_EMAIL", "").strip().lower()


def _role(v):
    """With GA_OWNER_EMAIL set, owner means signed in with that Google account; stored roles don't count."""
    oe = owner_email()
    return v["role"] if not oe else ("owner" if (v.get("email") or "").lower() == oe and v.get("google") else "guest")


def _person(d, pid):
    # Prefer the most recent record for pid so older sessions don't mask updated name/role/google info.
    matches = [(k, v) for k, v in d["users"].items() if _pid(k, v) == pid]
    if not matches:
        return None
    matches.sort(key=lambda kv: kv[1].get("created") or "")
    return matches[-1][1]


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
        if not inv or inv["expires"] <= time.time() or (inv["role"] == "owner" and owner_email()):
            return None
        sess = secrets.token_urlsafe(32)
        if inv.get("pid"):
            p = _person(d, inv["pid"])
            if not p:
                return None
            rec = {"name": p["name"], "role": p["role"], "pid": inv["pid"], **{k: p[k] for k in ("google", "email") if k in p}}
        elif name:
            rec = {"name": name, "role": inv["role"], "pid": _h(sess)[:12]}
        else:
            return None
        del d["invites"][_h(code)]
        d["users"][_h(sess)] = {**rec, "created": time.strftime("%Y-%m-%d %H:%M")}
        _save(d)
    return sess


def google_client_id():
    return os.environ.get("GA_GOOGLE_CLIENT_ID", "")


def google_claims(credential):
    """Verify a Google ID token with Google's tokeninfo endpoint (it checks signature and expiry): claims or None."""
    cid = google_client_id()
    if not cid or not credential:
        return None
    try:
        with urllib.request.urlopen("https://oauth2.googleapis.com/tokeninfo?" + urlencode({"id_token": credential}), timeout=10) as r:
            c = json.load(r)
    except (OSError, ValueError):
        return None
    ok = (c.get("aud") == cid and c.get("iss") in ("accounts.google.com", "https://accounts.google.com")
          and str(c.get("email_verified")).lower() == "true" and int(c.get("exp") or 0) > time.time() and c.get("sub"))
    return c if ok else None


def google_login(claims, code=None, pid=None):
    """With pid: link this Google account to that player ("linked"). Else a new session token for the
    player linked to it, or for a new player from invite code; None if this Google account isn't allowed."""
    sub, email = claims["sub"], (claims.get("email") or "").strip().lower()
    with _lock:
        d = _load()
        owner_pid = next((_pid(k, v) for k, v in d["users"].items() if v.get("google") == sub), None)
        if pid:
            if owner_pid and owner_pid != pid:
                return None  # already someone else's
            for k, v in d["users"].items():
                if _pid(k, v) == pid:
                    v["google"] = sub
                    if email:
                        v["email"] = email
            _save(d)
            return "linked"
        sess = secrets.token_urlsafe(32)
        if owner_pid:
            p = _person(d, owner_pid)
            rec = {"name": p["name"], "role": p["role"], "pid": owner_pid}
        elif owner_email() and email == owner_email():
            # The owner's Google needs no invite. A new player, never merged into a stored "owner" (that may be a stray owner link).
            rec = {"name": " ".join(str(claims.get("given_name") or "Owner").split())[:30], "role": "owner", "pid": _h(sess)[:12]}
        else:
            inv = code and d["invites"].get(_h(code))
            if not inv or inv["expires"] <= time.time() or inv.get("pid"):
                return None
            del d["invites"][_h(code)]
            name = " ".join(str(claims.get("given_name") or claims.get("name") or (email or "player").split("@")[0]).split())[:30]
            rec = {"name": name, "role": inv["role"], "pid": _h(sess)[:12]}
        entry = {**rec, "google": sub, "created": time.strftime("%Y-%m-%d %H:%M")}
        if email:
            entry["email"] = email
        d["users"][_h(sess)] = entry
        _save(d)
    return sess


def cookie(header, name):
    """One cookie's value. Not SimpleCookie: it drops every cookie after one it can't parse, such as Google's
    g_state={"i_l":0} that the sign-in page sets, which logged everyone out for good."""
    for part in (header or "").split(";"):
        k, _, v = part.strip().partition("=")
        if k == name:
            return v.strip().strip('"')
    return ""


def lookup(cookie_header):
    """The user dict for a Cookie header ({id, name, role, token}), or None."""
    tok = cookie(cookie_header, COOKIE)
    if not tok:
        return None
    sha = _h(tok)
    u = _load()["users"].get(sha)
    return u and {"id": _pid(sha, u), "name": u["name"], "role": _role(u), "google": bool(u.get("google")), "token": tok}


def listing():
    d = _load()
    now = time.time()
    people = {}
    for k, v in d["users"].items():
        pid = _pid(k, v)
        p = people.setdefault(pid, {"id": pid, "name": v["name"], "role": _role(v), "email": v.get("email"), "created": v["created"], "devices": 0})
        p["devices"] += not v.get("out")
    return {"users": list(people.values()),
            "pendingInvites": sum(v["expires"] > now for v in d["invites"].values())}


def revoke(uid):
    """Remove a guest (all their devices) by id; owners can't be removed from the app."""
    with _lock:
        d = _load()
        keys = [k for k, v in d["users"].items() if uid and _pid(k, v) == uid and _role(v) == "guest"]
        for k in keys:
            del d["users"][k]
        _save(d)
    return len(keys)


def logout(token):
    """Forget this one device's session (other devices and the Google link stay)."""
    if not token:
        return False
    with _lock:
        d = _load()
        gone = d["users"].pop(_h(token), None)
        if gone and gone.get("google") and not any(_pid(k, v) == _pid(_h(token), gone) for k, v in d["users"].items()):
            # Their last device: keep the Google-linked player (name, link, saved teams) under a key no cookie can match.
            d["users"][_h(secrets.token_urlsafe(32))] = {**gone, "pid": _pid(_h(token), gone), "out": True}
        _save(d)
    return bool(gone)


def set_current(user):
    _who.user = user


def current():
    return getattr(_who, "user", None) or {}


if __name__ == "__main__":
    if sys.argv[1:] != ["owner"]:
        sys.exit("usage: python3 access.py owner")
    if owner_email():
        sys.exit("GA_OWNER_EMAIL is set: the owner signs in at /login with that Google account; owner links are off.")
    base = os.environ.get("GA_PUBLIC_URL", "http://<this-pi>:8090").rstrip("/")
    print(f"Owner login, one use, 7 days: {base}/i/{invite('owner')}")