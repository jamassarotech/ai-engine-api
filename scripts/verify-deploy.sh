#!/usr/bin/env bash
# Waits until the API is served by a process started after the deploy began.
# "railway up --ci" returns after the build, so a crash on startup or a failed
# migration only shows up here: the old process keeps answering /health.
# Usage: verify-deploy.sh <api-url> <deploy-start-epoch-seconds>
set -euo pipefail

url="${1%/}"
started="$2"
deadline=$(( $(date +%s) + ${VERIFY_TIMEOUT_SECONDS:-600} ))

while (( $(date +%s) < deadline )); do
  uptime=$(curl -fsS -m 10 "$url/health" 2>/dev/null | jq -r '.uptime | floor' 2>/dev/null || true)
  if [[ "$uptime" =~ ^[0-9]+$ ]] && (( $(date +%s) - uptime >= started )); then
    # An empty search is rejected with 400 before any paid API call.
    status=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST "$url/api/search/stream" \
      -H 'Content-Type: application/json' -d '{}' || true)
    if [[ "$status" == "400" ]]; then
      echo "New version is live (uptime ${uptime}s)"
      exit 0
    fi
    echo "New process is up, but POST /api/search/stream answered $status"
  else
    echo "Waiting for the new version (uptime: ${uptime:-no answer})"
  fi
  sleep "${VERIFY_INTERVAL_SECONDS:-10}"
done

echo "The new version did not go live in time. Check the deploy logs in Railway." >&2
exit 1
