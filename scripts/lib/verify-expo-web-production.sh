#!/usr/bin/env bash
# Verify fresh bundles before carried chunks can mask stale telemetry or origins.
# Metro inlines these public settings at export time.
set -euo pipefail
js_glob="$RUNNER_TEMP/app-standalone/_expo/static/js/web"
for origin in ws.boardsesh.com www.boardsesh.com; do
  if ! grep -Fql "$origin" "$js_glob"/*.js; then
    echo "::error::Expected origin '$origin' not found in $js_glob/*.js — stale env baked into the export?" >&2
    exit 1
  fi
  echo "ok: found '$origin' in the emitted bundles"
done

# Sentry: match the DSN's ingest host, not the whole DSN, so the log
# never echoes the key portion.
if ! grep -Fql "o4510644927660032.ingest.us.sentry.io" "$js_glob"/*.js; then
  echo "::error::Sentry DSN not baked into the export — app.boardsesh.com would ship with no crash reporting." >&2
  exit 1
fi
echo "ok: found the Sentry ingest host in the emitted bundles"

if [ -z "${POSTHOG_KEY:-}" ]; then
  echo "::error::vars.NEXT_PUBLIC_POSTHOG_KEY is unset — the export would ship with analytics disabled." >&2
  exit 1
fi
if ! grep -Fql "$POSTHOG_KEY" "$js_glob"/*.js; then
  echo "::error::PostHog key not baked into the export — app.boardsesh.com would ship with no analytics." >&2
  exit 1
fi
echo "ok: found the PostHog key in the emitted bundles"

if ! grep -Fql "production-web" "$js_glob"/*.js; then
  echo "::error::EXPO_PUBLIC_SENTRY_ENVIRONMENT not baked in — app events would be indistinguishable from the native fleet." >&2
  exit 1
fi
echo "ok: found the production-web environment tag in the emitted bundles"
