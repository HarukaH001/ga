#!/usr/bin/env bash
# Refreshes the e2e fixture DB from the live Pi (hub@10.0.4.11). The DB holds real match history —
# it is gitignored; every dev copies their own. Run once before the first e2e run.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p fixtures
scp -i ~/.ssh/pi_hub_ed25519 hub@10.0.4.11:.config/ga-games/ga.sqlite3 fixtures/ga.sqlite3
echo "fixture DB: $(ls -la fixtures/ga.sqlite3)"
