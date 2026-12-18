#!/usr/bin/env bash
set -euo pipefail

BOARDSESH_EXPORT_EXPECT_URLS="https://ws.boardsesh.com https://www.boardsesh.com" \
  bash scripts/build-expo-web-export.sh --subdomain "$RUNNER_TEMP/app-standalone"

# The Linux runners use GNU tar. Preserve hidden Metro assets (.pnpm/) while
# making comparisons between runners independent of clocks and ownership.
LC_ALL=C tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
  -cf "$RUNNER_TEMP/app-standalone.tar" -C "$RUNNER_TEMP" app-standalone
digest=$(sha256sum "$RUNNER_TEMP/app-standalone.tar" | cut -d' ' -f1)
echo "digest=$digest" >> "$GITHUB_OUTPUT"
echo "artifact=app-standalone-$GITHUB_SHA-$GITHUB_RUN_ATTEMPT" >> "$GITHUB_OUTPUT"
{
  echo '### Expo browser export'
  echo "- Source tree: $(git rev-parse 'HEAD^{tree}')"
  echo "- Node: $(node --version)"
  echo "- SHA-256: $digest"
} >> "$GITHUB_STEP_SUMMARY"
