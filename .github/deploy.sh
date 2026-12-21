#!/usr/bin/env bash
# Deploy the Go server on the Pi (run by .github/workflows/deploy.yml, from the commit being deployed).
#   deploy.sh deploy <sha>   build that commit's server on the Pi, swap ~/ga-bin/ga-server, restart both pods
# Layout: nginx (user service ga-lb) listens on :8090, where cloudflared and the LAN connect, and routes
# every request to the live pod (LB/active). Two pods, ga-go@8091 and ga-go@8092, each run the same static
# binary ~/ga-bin/ga-server (WorkingDirectory %h/ga, GA_STATIC_DIR %h/ga) on :8091/:8092; both share
# ~/.config (SQLite history, sign-ins, keys, AI state), so a deploy never loses anything. Deploys are
# sequential restarts — one pod keeps serving while the other comes up. The old Python pods (ga-pod@*,
# instant rollback: enable + start, state files are shared) are held down in setup: they must never race
# for the ports again (the 2026-12-20 incident — this script's old python branch kept starting ga-pod@*
# onto ports ga-go holds, and every push to main went red).
set -euo pipefail
export XDG_RUNTIME_DIR=/run/user/$(id -u)
REPO=~/ga SLOTS=~/ga-slots BIN=~/ga-bin/ga-server LB=${GA_LB:-~/ga-lb} UNITS=${GA_UNITS:-~/.config/systemd/user}
mkdir -p "$(dirname "$BIN")" "$LB/tmp" "$UNITS"
health() { curl -s -m 3 "http://127.0.0.1:$1/healthz" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['$2'])" 2>/dev/null || echo none; }
active() { cat "$LB/active" 2>/dev/null || true; }   # port of the live pod

setup() {  # idempotent: units, nginx config, go pods enabled for boot, python pods held down
  cat > "$UNITS/ga-go@.service" <<'UNIT'
[Unit]
Description=Gundam Assemble Go server on port %i (behind ga-lb)
[Service]
WorkingDirectory=%h/ga
Environment=GA_STATIC_DIR=%h/ga
Environment=GA_API_VERSION_JS=%h/ga/api-version.js
Environment=GA_AA_DEFAULTS=%h/ga/aa-defaults.json
ExecStart=%h/ga-bin/ga-server %i
Restart=always
TimeoutStopSec=660
[Install]
WantedBy=default.target
UNIT
  # Carry the old Python units' settings drop-ins (GA_GOOGLE_CLIENT_ID, GA_PUBLIC_URL,
  # GA_OWNER_EMAIL, provider keys) into the Go pods. Without them Google sign-in is off:
  # anonymous visitors get the static game page instead of the /login redirect, and /login
  # has no Google button. Existing ga-go@.service.d files are never overwritten.
  if [ ! -d "$UNITS/ga-go@.service.d" ] || [ -z "$(ls -A "$UNITS/ga-go@.service.d" 2>/dev/null)" ]; then
    mkdir -p "$UNITS/ga-go@.service.d"
    for d in "$UNITS/ga-game.service.d" "$UNITS/ga-pod@.service.d"; do
      if [ -d "$d" ]; then
        for f in "$d"/*.conf; do
          [ -e "$f" ] && cp "$f" "$UNITS/ga-go@.service.d/"
        done
      fi
    done
  fi
  cat > "$UNITS/ga-lb.service" <<'UNIT'
[Unit]
Description=Gundam Assemble load balancer (nginx, user instance; the system nginx on :80 is printhub's, not this)
[Service]
ExecStart=/usr/sbin/nginx -p %h/ga-lb -e %h/ga-lb/error.log -c %h/ga-lb/nginx.conf -g "daemon off;"
ExecReload=/usr/sbin/nginx -p %h/ga-lb -e %h/ga-lb/error.log -c %h/ga-lb/nginx.conf -s reload
Restart=always
[Install]
WantedBy=default.target
UNIT
  cat > "$LB/nginx.conf" <<CONF
worker_processes 1;
pid $LB/nginx.pid;
events { worker_connections 512; }
http {
  access_log off;
  client_body_temp_path $LB/tmp/body; proxy_temp_path $LB/tmp/proxy;
  fastcgi_temp_path $LB/tmp/fcgi; uwsgi_temp_path $LB/tmp/uwsgi; scgi_temp_path $LB/tmp/scgi;
  client_max_body_size 20m;
  upstream pod_8091 { server 127.0.0.1:8091; }
  upstream pod_8092 { server 127.0.0.1:8092; }
  include $LB/route.conf;
  server {
    listen 8090;
    location / {
      proxy_pass http://\$ga_pod;
      proxy_http_version 1.1;
      proxy_set_header Host \$host;
      proxy_set_header Connection "";
      proxy_read_timeout 300s;
      proxy_buffering off;
    }
  }
}
CONF
  # Rollback pods: keep the unit files, never let them start on their own — a ga-pod start on
  # 8091/8092 collides with ga-go and fails forever.
  systemctl --user disable --now ga-pod@8091 ga-pod@8092 2>/dev/null || true
  systemctl --user reset-failed ga-pod@8091 ga-pod@8092 2>/dev/null || true
  # The go pods must survive a reboot.
  systemctl --user enable ga-go@8091 ga-go@8092 2>/dev/null || true
  # The python slots are gone with the go pods; clear the worktrees the old script left behind.
  git -C "$REPO" worktree remove --force "$SLOTS/8091" 2>/dev/null || true
  git -C "$REPO" worktree remove --force "$SLOTS/8092" 2>/dev/null || true
  git -C "$REPO" worktree prune
  rmdir "$SLOTS" 2>/dev/null || true
  systemctl --user daemon-reload
  [ -f "$LB/route.conf" ] || route   # first run: nginx needs a route before anything answers on :8090
}

route() {  # route.conf: every request to the live pod
  printf 'map $http_x_ga_api $ga_pod {\n  default pod_%s;\n}\n' "$(active)" > "$LB/route.conf"
  /usr/sbin/nginx -p "$LB" -e "$LB/error.log" -c "$LB/nginx.conf" -t -q
  if systemctl --user is-active -q ga-lb; then systemctl --user reload ga-lb; else
    # First run: a few seconds of downtime, once.
    systemctl --user enable --now ga-lb; sleep 2
    if ! curl -s -o /dev/null -m 3 http://127.0.0.1:8090/healthz; then
      echo "::error::nginx did not come up"; exit 1
    fi
  fi
}

deploy() {
  local sha=$1 short tmp got
  short=$(git -C "$REPO" log -1 --format=%h "$sha"); short=${short:0:6}   # the server cuts to 6 (main.go gitShort)
  echo "deploying $short"
  tmp=$(mktemp -d)
  git -C "$REPO" archive "$sha" | tar -x -C "$tmp"
  ( cd "$tmp/server" && CGO_ENABLED=0 go build -o "$BIN.new" ./cmd/ga-server )   # arm64 native, static
  rm -rf "$tmp"
  git -C "$REPO" reset --hard -q "$sha"   # deploy owns ~/ga (it is the served static dir and what gitShort reads)
  # swap the binary — mv, not cp: cp onto the running executable is "Text file busy"
  mv "$BIN" "$BIN.prev"; mv "$BIN.new" "$BIN"
  # sequential restarts: one pod keeps serving while the other comes up
  systemctl --user restart ga-go@8091
  for _ in $(seq 20); do [ "$(health 8091 remix)" != none ] && break; sleep 1; done
  systemctl --user restart ga-go@8092
  for _ in $(seq 20); do [ "$(health 8092 remix)" != none ] && break; sleep 1; done
  got=$(health 8092 remix)
  client=$(health 8092 client)
  # the deployed build shows "v2.0-<commit>" (no date, user 2026-12-20) plus an 8-hex hash of the
  # served client files (main.go clientHash, its own healthz/me field) — an old binary shows a
  # dated remix and no client field, so both checks prove the new binary and its self-heal took over
  if [ "$got" != "v2.0-$short" ] || ! [[ "$client" =~ ^[0-9a-f]{8}$ ]]; then
    echo "::error::ga-go did not take $short (remix: $got, client: $client); rolling the binary back"
    mv "$BIN" "$BIN.bad"; mv "$BIN.prev" "$BIN"
    systemctl --user restart ga-go@8091 ga-go@8092
    exit 1
  fi
  echo "live: ga-go ($(health 8091 remix) / $(health 8092 remix))"
}

case "${1:-}" in
  deploy) setup; deploy "$2" ;;
  *) echo "usage: $0 deploy <sha>"; exit 2 ;;
esac
