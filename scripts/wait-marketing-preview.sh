#!/usr/bin/env bash
# Keep ci-status pending while the separate, trusted preview workflow runs.
# A missing status must never fall through as a successful preview.
set -euo pipefail
CONTEXT="marketing-video/$PR"
for _ in {1..230}; do
  state="$(gh api "repos/$GITHUB_REPOSITORY/commits/$HEAD_SHA/statuses?per_page=100" \
    | jq -r --arg context "$CONTEXT" '[.[] | select(.context == $context and .creator.login == "github-actions[bot]")][0].state // "pending"')" || state=pending
  case "$state" in
    success) exit 0 ;;
    failure|error)
      echo "::error::Marketing preview failed. Check the PR comment and rerun after fixing it."
      exit 1
      ;;
  esac
  sleep 60
done
echo "::error::No verified marketing preview for this commit."
exit 1
