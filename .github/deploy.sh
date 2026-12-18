#!/usr/bin/env bash
# Blue-green deploy on the Pi (run by .github/workflows/deploy.yml, from the commit being deployed).
#   deploy.sh deploy <sha>   start <sha> in the idle pod, health-check it, switch nginx to it, stop the old pod
# Layout: nginx (user service ga-lb) listens on :8090, where cloudflared and the LAN connect. Two pods,
# ga-pod@8091 and ga-pod@8092, each run remote_server.py from its own git worktree ~/ga-slots/<port>.
# Both pods share ~/.config (SQLite history, sign-ins, keys, AI plan), so a player never notices the switch.
# The switch sends every request to the new pod at once (user's rule, also on a breaking API change: the
# new server still serves deprecated API versions, see api-version.js). The old pod gets SIGTERM right away:
# it accepts nothing new and exits when its requests in flight, AI calls included, are done (<= 150 s).
set -euo pipefail
export XDG_RUNTIME_DIR=/run/user/$(id -u)
REPO=~/ga SLOTS=~/ga-slots LB=${GA_LB:-~/ga-lb} UNITS=${GA_UNITS:-~/.config/systemd/user}
mkdir -p "$SLOTS" "$LB/tmp" "$UNITS"
health() { curl -s -m 3 "http://127.0.0.1:$1/healthz" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['$2'])" 2>/dev/null || echo none; }
active() { cat "$LB/active" 2>/dev/null || true; }   # port of the live pod

setup() {  # idempotent: units, nginx config, first switch from the old single ga-game service
  cat > "$UNITS/ga-pod@.service" <<'UNIT'
[Unit]
Description=Gundam Assemble pod on port %i (blue-green, behind ga-lb)
[Service]
WorkingDirectory=%h/ga-slots/%i
ExecStart=/usr/bin/python3 %h/ga-slots/%i/remote_server.py %i
Restart=always
# SIGTERM = graceful: no new requests, finish those in flight (an AI call: 90 s, an async one up to 600 s)
TimeoutStopSec=660
[Install]
WantedBy=default.target
UNIT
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
  # The old service's settings (public URL, AI env) apply to both pods.
  if [ -d "$UNITS/ga-game.service.d" ]; then mkdir -p "$UNITS/ga-pod@.service.d"; cp "$UNITS"/ga-game.service.d/*.conf "$UNITS/ga-pod@.service.d/"; fi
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
  # Gone with the switch-at-once rollout (2026-12-16): the timer that retired a pod kept for an old API.
  systemctl --user disable --now ga-retire.timer >/dev/null 2>&1 || true
  rm -f "$UNITS/ga-retire.service" "$UNITS/ga-retire.timer" "$LB/deploy.sh" "$LB/kept"
  systemctl --user daemon-reload
}

route() {  # route.conf: every request to the live pod
  printf 'map $http_x_ga_api $ga_pod {\n  default pod_%s;\n}\n' "$(active)" > "$LB/route.conf"
  /usr/sbin/nginx -p "$LB" -e "$LB/error.log" -c "$LB/nginx.conf" -t -q
  if systemctl --user is-active -q ga-lb; then systemctl --user reload ga-lb; else
    # First run: the old single service holds :8090 until now (a few seconds of downtime, once).
    systemctl --user disable --now ga-game 2>/dev/null || true
    systemctl --user enable --now ga-lb; sleep 2
    if ! curl -s -o /dev/null -m 3 http://127.0.0.1:8090/healthz; then
      echo "::error::nginx did not come up, back to the single ga-game service"
      systemctl --user disable --now ga-lb || true; systemctl --user enable --now ga-game; rm -f "$LB/active"; exit 1
    fi
  fi
}

deploy() {
  local sha=$1 cur new
  cur=$(active)
  new=8091; [ "$cur" = 8091 ] && new=8092
  systemctl --user stop "ga-pod@$new" 2>/dev/null || true
  git -C "$REPO" worktree remove --force "$SLOTS/$new" 2>/dev/null || rm -rf "$SLOTS/$new"
  git -C "$REPO" worktree prune
  git -C "$REPO" worktree add --detach "$SLOTS/$new" "$sha"
  systemctl --user enable "ga-pod@$new" 2>/dev/null || true; systemctl --user restart "ga-pod@$new"
  for _ in $(seq 60); do [ "$(health "$new" remix)" != none ] && break; sleep 1; done
  if [ "$(health "$new" remix)" = none ]; then
    echo "::error::new pod $new did not answer; the live pod ${cur:-none} keeps serving"
    systemctl --user stop "ga-pod@$new"; exit 1
  fi
  echo "$new" > "$LB/active"
  route
  echo "live: pod $new ($(health "$new" remix), API $(health "$new" api))"
  git -C "$REPO" merge -q --ff-only "$sha" 2>/dev/null || true  # keep ~/ga on the deployed commit for manual work
  if [ -n "$cur" ]; then
    systemctl --user disable "ga-pod@$cur" 2>/dev/null || true
    systemctl --user stop "ga-pod@$cur"  # graceful: returns once its requests in flight are done
    echo "stopped old pod $cur"
  fi
}

case "${1:-}" in
  deploy) setup; deploy "$2" ;;
  *) echo "usage: $0 deploy <sha>"; exit 2 ;;
esac
