#!/usr/bin/env bash
# Blue-green deploy on the Pi (run by .github/workflows/deploy.yml, from the commit being deployed).
#   deploy.sh deploy <sha>   start <sha> in the idle pod, health-check it, switch nginx to it, retire the old pod
#   deploy.sh retire         stop a pod kept for an older API version once nobody has used it for 10 minutes
#                            (a user timer, ga-retire.timer, runs this every 5 minutes from ~/ga-lb/deploy.sh)
# Layout: nginx (user service ga-lb) listens on :8090, where cloudflared and the LAN connect. Two pods,
# ga-pod@8091 and ga-pod@8092, each run remote_server.py from its own git worktree ~/ga-slots/<port>.
# Both pods share ~/.config (SQLite history, sign-ins, keys, AI plan), so a player never notices the switch.
# Same API version: the old pod gets no new requests, finishes what it is doing (100 s) and stops.
# New API version (api-version.js bumped): pages that still send the old X-GA-API keep going to the old pod
# until it has been idle 10 minutes; then it stops and those pages get HTTP 426 and reload. At most 2 versions.
set -euo pipefail
export XDG_RUNTIME_DIR=/run/user/$(id -u)
REPO=~/ga SLOTS=~/ga-slots LB=${GA_LB:-~/ga-lb} UNITS=${GA_UNITS:-~/.config/systemd/user}
mkdir -p "$SLOTS" "$LB/tmp" "$UNITS"
health() { curl -s -m 3 "http://127.0.0.1:$1/healthz" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['$2'])" 2>/dev/null || echo none; }
active() { cat "$LB/active" 2>/dev/null || true; }   # port of the pod new pages go to
kept() { cat "$LB/kept" 2>/dev/null || true; }       # "port api" of a pod kept for an older API version

setup() {  # idempotent: units, nginx config, first switch from the old single ga-game service
  cat > "$UNITS/ga-pod@.service" <<'UNIT'
[Unit]
Description=Gundam Assemble pod on port %i (blue-green, behind ga-lb)
[Service]
WorkingDirectory=%h/ga-slots/%i
ExecStart=/usr/bin/python3 %h/ga-slots/%i/remote_server.py %i
Restart=always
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
  # Every 5 minutes: stop a pod kept for an older API version once its players are gone.
  [ "$0" -ef "$LB/deploy.sh" ] || cp "$0" "$LB/deploy.sh"
  cat > "$UNITS/ga-retire.service" <<'UNIT'
[Unit]
Description=Retire the Gundam Assemble pod kept for an older API version once idle
[Service]
Type=oneshot
ExecStart=/bin/bash %h/ga-lb/deploy.sh retire
UNIT
  cat > "$UNITS/ga-retire.timer" <<'UNIT'
[Unit]
Description=Check every 5 minutes for an old-API Gundam Assemble pod to retire
[Timer]
OnBootSec=5min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now ga-retire.timer >/dev/null 2>&1 || true
}

route() {  # route.conf: default to the active pod; the kept pod only for pages of its API version
  local k; k=$(kept)
  { echo 'map $http_x_ga_api $ga_pod {'; echo "  default pod_$(active);"
    [ -n "$k" ] && echo "  \"${k#* }\" pod_${k% *};"
    echo '}'; } > "$LB/route.conf"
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
  local sha=$1 cur new k wait
  cur=$(active); k=$(kept)
  new=8091; [ "$cur" = 8091 ] && new=8092
  if [ -n "$k" ] && [ "${k% *}" = "$new" ]; then echo "replacing pod $new kept for API ${k#* }: its pages will reload"; rm -f "$LB/kept"; fi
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
  local oldapi newapi; newapi=$(health "$new" api); oldapi=$( [ -n "$cur" ] && health "$cur" api || echo none)
  echo "$new" > "$LB/active"
  if [ -n "$cur" ] && [ "$oldapi" != none ] && [ "$oldapi" != "$newapi" ]; then echo "$cur $oldapi" > "$LB/kept"; fi
  route
  echo "live: pod $new ($(health "$new" remix), API $newapi)"
  git -C "$REPO" merge -q --ff-only "$sha" 2>/dev/null || true  # keep ~/ga on the deployed commit for manual work
  if [ -n "$cur" ] && [ ! -s "$LB/kept" ]; then
    sleep 100  # same API: let the old pod finish an AI call in flight (ask budget 90 s), then stop it
    systemctl --user stop "ga-pod@$cur"; systemctl --user disable "ga-pod@$cur" 2>/dev/null || true
    echo "stopped old pod $cur"
  fi
}

retire() {  # stop the pod kept for an older API version once its pages are gone
  local k; k=$(kept); [ -n "$k" ] || { echo "no old pod kept"; return; }
  local idle; idle=$(health "${k% *}" idle)
  if [ "$idle" = none ] || [ "$idle" -ge 600 ]; then
    rm -f "$LB/kept"; route
    systemctl --user stop "ga-pod@${k% *}"; systemctl --user disable "ga-pod@${k% *}" 2>/dev/null || true
    echo "retired pod ${k% *} (API ${k#* }); its pages now get 426 and reload"
  else echo "pod ${k% *} (API ${k#* }) used ${idle}s ago, kept"; return 1; fi
}

case "${1:-}" in
  deploy) setup; deploy "$2" ;;
  retire) retire || true ;;
  *) echo "usage: $0 deploy <sha> | retire"; exit 2 ;;
esac
