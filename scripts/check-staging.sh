#!/usr/bin/env bash
set -euo pipefail
npm run stage:prepare
node scripts/staging.mjs serve > .stage/server.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true' EXIT
for attempt in {1..40}; do
  kill -0 "$server_pid" 2>/dev/null || { cat .stage/server.log; exit 1; }
  if curl -fsS --cacert .stage/tls.crt https://127.0.0.1:4173/health > /dev/null 2>&1; then break; fi
  sleep 0.25
done
node scripts/dast.mjs
WALLET_HTTPS_STAGE=1 npm run test:browser
