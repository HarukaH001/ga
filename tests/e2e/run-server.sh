#!/usr/bin/env bash
# Scratch Go server for the e2e suite: fresh HOME so every state file (access, settings, AI jobs,
# e2ee key) lands in a throwaway dir, the fixture match-history DB, and the repo's static dir.
# Playwright's webServer starts this once per run; the suite talks to http://127.0.0.1:8111.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd ../.. && pwd)"
SCRATCH="${GA_E2E_SCRATCH:-/tmp/ga-e2e}"
BIN="$SCRATCH/ga-server"
mkdir -p "$SCRATCH"
( cd "$ROOT/server" && go build -o "$BIN" ./cmd/ga-server )
node seed.mjs "$SCRATCH"
export HOME="$SCRATCH"
export GA_STATIC_DIR="$ROOT" GA_API_VERSION_JS="$ROOT/api-version.js" GA_AA_DEFAULTS="$ROOT/aa-defaults.json"
export OLLAMA_URL="http://127.0.0.1:9"   # dead port: no local ollama in tests, the chain just marks it down
exec "$BIN" 8111
