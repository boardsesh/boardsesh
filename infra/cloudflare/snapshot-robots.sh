#!/usr/bin/env bash
set -euo pipefail

policy=infra/cloudflare/snapshot-policy.txt
host=https://snapshots.boardsesh.com

case "$1" in
  publish)
    # Unrelated zone changes need no R2 credentials once the policy is live.
    url="$host/snapshot-policy.txt"
    if curl -fsS --max-time 10 "$url?probe=${GITHUB_RUN_ID:-local}" | cmp -s "$policy" -; then
      exit 0
    fi
    # Publish the destination before enabling the redirect.
    curl --fail-with-body --silent --show-error --upload-file "$policy" \
      -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN:?}" \
      -H 'Content-Type: text/plain; charset=utf-8' \
      "https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID:?}/r2/buckets/boardsesh-board-snapshots/objects/snapshot-policy.txt" |
      jq -e '.success == true' >/dev/null
    ;;
  verify) url="$host/robots.txt" ;;
  *) exit 2 ;;
esac

# Allow time for edge propagation. Compare the entire response so that
# prepended managed directives fail the deploy even on an HTTP 200.
for attempt in {1..12}; do
  if curl -fsSL --max-time 10 --max-redirs 1 --proto '=https' "$url" | diff -u "$policy" -; then
    exit 0
  fi
  sleep 5
done
echo "Snapshot policy mismatch at $url" >&2
exit 1
