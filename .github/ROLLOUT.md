# Rollout (blue-green on the Pi)

```
cloudflared / LAN ──> :8090 nginx (user service ga-lb, config ~/ga-lb) ──> pod A :8091  ~/ga-slots/8091
                                                                      └─> pod B :8092  ~/ga-slots/8092
```

A merge to `main` runs `.github/workflows/deploy.yml` on the Pi:

1. `.github/selftest.py` runs on the new commit in a scratch copy (every AI prompt kind, `/healthz`, API version check). Fail = nothing changes.
2. `.github/deploy.sh deploy <sha>` checks the commit out in the idle pod's worktree, starts it, waits for `/healthz`, then points nginx at it (`nginx -s reload`: open requests finish on the old pod).
3. Same API version: the old pod stops 100 s later (an AI call in flight has a 90 s budget).
   New API version: the old pod stays for pages that still send the old `X-GA-API` header. `ga-retire.timer` (every 5 min) stops it once it has been idle 10 minutes; after that an old page gets HTTP 426, shows "new version" and reloads after the player taps OK.

Both pods share `~/.config` (sign-ins, keys, match history SQLite, AI plan in `ga-ai-state.json`), so a switch is invisible.
Not shared: a guest's model pick in PLAY (memory only) falls back to the guest default after a switch.

## API version rule

`api-version.js` holds the one number (the server reads it from there). Bump it only for a breaking change of `/api/*` (a request or answer an old page can't handle). At most two versions run: the new one and the one still being played. When you bump it, nothing else is needed: the old pod serves the old pages until they are gone.

## By hand on the Pi

- State: `cat ~/ga-lb/active ~/ga-lb/kept 2>/dev/null; systemctl --user status ga-lb 'ga-pod@*'`
- Health of a pod: `curl -s 127.0.0.1:8091/healthz` (idle seconds, version, API)
- Retire now: `bash ~/ga-lb/deploy.sh retire`
