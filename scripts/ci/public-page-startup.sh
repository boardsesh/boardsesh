#!/usr/bin/env bash
# Compare two already-built production revisions against one isolated seeded backend.
set -euo pipefail
candidate_root=$(git rev-parse --show-toplevel)
baseline_root=${1:?Pass the baseline checkout directory}
artifact_dir=${2:?Pass the artifact directory}
baseline_root=$(cd "$baseline_root" && pwd)
mkdir -p "$artifact_dir"
artifact_dir=$(cd "$artifact_dir" && pwd)
for checkout in "$baseline_root" "$candidate_root"; do
  [[ -s "$checkout/packages/web/.next/BUILD_ID" ]] || {
    echo "Missing production build: $checkout" >&2; exit 1;
  }
done
runtime_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/public-page-startup-XXXXXXXX")
database_container=
backend_pid=
baseline_pid=
candidate_pid=
cleanup() {
  for pid in "$candidate_pid" "$baseline_pid" "$backend_pid"; do
    if [[ -n "$pid" ]]; then kill -TERM -- "-$pid" 2>/dev/null || true; fi
  done
  if [[ -n "$database_container" ]]; then docker stop "$database_container" >/dev/null || true; fi
  rm -rf -- "$runtime_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for port in 3000 3001 8080; do
  if (echo >/dev/tcp/127.0.0.1/"$port") 2>/dev/null; then
    echo "Startup comparison requires free loopback port $port" >&2; exit 1
  fi
done
cd "$candidate_root"
image=$(docker compose -f docker-compose.yml config --images postgres)
[[ "$image" =~ ^ghcr.io/boardsesh/boardsesh-dev-db@sha256:[0-9a-f]{64}$ ]] || {
  echo 'Expected the digest-pinned seeded database image' >&2; exit 1;
}
printf '%s\n' "$image" > "$artifact_dir/database-image.txt"
database_container=$(docker run -d --rm --shm-size=256m -p 127.0.0.1::5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=password -e POSTGRES_DB=main "$image")
db_binding=$(docker port "$database_container" 5432/tcp)
[[ "$db_binding" =~ ^127\.0\.0\.1:[0-9]+$ ]]
export DATABASE_URL="postgresql://postgres:password@$db_binding/main"
export READ_REPLICA_URL='' ADMIN_DATABASE_URL="$DATABASE_URL" WEB_DATABASE_URL=''
for ((attempt=0; attempt<60; attempt++)); do
  if docker exec "$database_container" pg_isready -h 127.0.0.1 -U postgres -d main >/dev/null; then break; fi
  sleep 1
done
docker exec "$database_container" pg_isready -h 127.0.0.1 -U postgres -d main
SYNC_CUTOFF_ADMIN_DATABASE_URL="$DATABASE_URL" SYNC_CUTOFF_DEVELOPMENT_BOOTSTRAP=true \
  vp exec tsx packages/db/scripts/bootstrap-sync-deletions-cutoff-development.ts --apply
(cd packages/db && vp exec drizzle-kit migrate)
vp exec tsx packages/db/scripts/ensure-dev-job-queue-schema.ts
PUBLIC_PAGE_STARTUP_SEED=1 vp exec tsx packages/db/scripts/seed-public-page-startup.ts

export NEXTAUTH_SECRET=public-startup-ci-only IRON_SESSION_PASSWORD=public-startup-ci-only-no-authentication
export NEXT_PUBLIC_WS_URL=ws://127.0.0.1:8080/graphql BACKEND_INTERNAL_URL=http://127.0.0.1:8080/graphql
export REDIS_URL='' BOARDSESH_E2E=1 SENTRY_DSN='' POSTHOG_API_KEY=''
export SENTRY_ENVIRONMENT=test NEXT_TELEMETRY_DISABLED=1
export NODE_ENV=production BATCH_FAMILIES_DISABLED=all
export NEXTAUTH_URL=http://127.0.0.1:3000
(cd packages/backend && exec setsid env PORT=8080 vp exec tsx src/index.ts) > "$artifact_dir/backend.log" 2>&1 &
backend_pid=$!

package_runtime() {
  local checkout=$1 revision=$2
  local destination="$runtime_dir/$revision"
  mkdir -p "$destination"
  rsync -a --exclude='.env*' --exclude='.next/cache' "$checkout/packages/web/.next/standalone/" "$destination/"
  local web_dir="$destination/packages/web"
  cmp "$checkout/packages/web/.next/BUILD_ID" "$web_dir/.next/BUILD_ID"
  rsync -a "$checkout/packages/web/.next/static/" "$web_dir/.next/static/"
  rsync -a "$checkout/packages/web/public/" "$web_dir/public/"
  mkdir -p "$artifact_dir/$revision"
  cp "$web_dir/.next/BUILD_ID" "$artifact_dir/$revision/BUILD_ID"
  git -C "$checkout" rev-parse HEAD > "$artifact_dir/$revision/source-sha.txt"
  # Client reference manifests retain source-module → compiled-chunk attribution.
  (
    cd "$checkout/packages/web/.next/server/app"
    find . -name '*client-reference-manifest.js' \
      \( -path '*/gym/*' -o -path '*/view/*' \) -print0 |
      tar --null -T - -czf "$artifact_dir/$revision/client-reference-manifests.tar.gz"
  )
}
package_runtime "$baseline_root" baseline
package_runtime "$candidate_root" candidate
(cd "$runtime_dir/baseline/packages/web" && exec setsid env HOSTNAME=127.0.0.1 PORT=3001 \
  NEXTAUTH_URL=http://127.0.0.1:3001 node server.js) > "$artifact_dir/baseline.log" 2>&1 &
baseline_pid=$!
(cd "$runtime_dir/candidate/packages/web" && exec setsid env HOSTNAME=127.0.0.1 PORT=3000 \
  NEXTAUTH_URL=http://127.0.0.1:3000 node server.js) > "$artifact_dir/candidate.log" 2>&1 &
candidate_pid=$!
for url in http://127.0.0.1:8080/health http://127.0.0.1:3001/docs http://127.0.0.1:3000/docs; do
  deadline=$((SECONDS + 90))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$backend_pid" || ! kill -0 "$baseline_pid" || ! kill -0 "$candidate_pid"; then
      tail -30 "$artifact_dir"/*.log >&2; exit 1
    fi
    if curl --noproxy '*' -fsS --max-time 3 "$url" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  curl --noproxy '*' -fsS --max-time 5 "$url" >/dev/null
done
# Populate the same catalogue before selecting the two fixtures once.
catalog_query='{"query":"{ popularBoardConfigs(input: {boardType: \"kilter\", limit: 1}) { configs { boardType } } }"}'
deadline=$((SECONDS + 180))
until curl --noproxy '*' -fsS --max-time 5 -H 'Content-Type: application/json' \
  --data "$catalog_query" "$BACKEND_INTERNAL_URL" | jq -e '.data.popularBoardConfigs.configs[0].boardType == "kilter"' >/dev/null; do
  if (( SECONDS >= deadline )); then echo 'Seeded Kilter catalogue did not become available' >&2; exit 1; fi
  sleep 1
done
vp exec tsx packages/web/scripts/measure-public-page-startup.ts \
  http://127.0.0.1:3001 http://127.0.0.1:3000 http://127.0.0.1:8080 \
  "$(git -C "$baseline_root" rev-parse HEAD)" "$(git rev-parse HEAD)" "$artifact_dir/measurements"
