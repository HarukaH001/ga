# Rollout (blue-green on the Pi)

```
cloudflared / LAN ──> :8090 nginx (user service ga-lb, config ~/ga-lb) ──> live pod :8091 or :8092 (worktree ~/ga-slots/<port>)
```

A merge to `main` runs `.github/workflows/deploy.yml` on the Pi:

1. `.github/selftest.py` runs on the new commit in a scratch copy (every AI prompt kind, `/healthz`, API versions). Fail = nothing changes.
2. `.github/deploy.sh deploy <sha>` checks the commit out in the idle pod's worktree, starts it and waits for `/healthz`. If it never answers, the live pod keeps serving.
3. nginx is reloaded to send **every** request to the new pod at once, and the old pod gets SIGTERM right away: it accepts nothing new and exits when its requests in flight (AI calls included: 90 s, async ones up to 600 s) are done. systemd allows 660 s.

Both pods share `~/.config` (sign-ins, keys, match history SQLite, AI plan in `ga-ai-state.json`), so a switch is invisible.
Not shared: a guest's model pick in PLAY (memory only) falls back to the guest default after a switch.

## API version rule (`api-version.js`, read by the server too)

Every `/api/` fetch sends `X-GA-API: <GA_API_VERSION>`. For a breaking change of `/api/*`:

1. Bump `GA_API_VERSION`, put the old number in `GA_API_DEPRECATED`, and keep the server code that handles the old shape. At most two versions: the new one and the one still being played.
2. Pages on the deprecated version keep working; their answers carry `X-GA-API-Deprecated`, and the page offers "new version, reload" once no game is running.
3. When `curl -s 127.0.0.1:<port>/healthz` shows the deprecated version unused for a while (`deprecatedLastUsed`, seconds), delete it from `GA_API_DEPRECATED` and delete its server code. A page still on it then gets **HTTP 426**, shows "new version" and reloads after the player taps OK.

## By hand on the Pi

- State: `cat ~/ga-lb/active; systemctl --user status ga-lb 'ga-pod@*'`
- Health of a pod: `curl -s 127.0.0.1:8091/healthz`
