#!/usr/bin/env bash
# Sourced only by the isolated production public-page harness after saving candidate runtime.
[[ -n "${CI:-}" ]] || { echo 'Baseline builds run only in isolated CI' >&2; exit 1; }
baseline_sha=${PUBLIC_CLIMB_BASELINE:-}
[[ "$baseline_sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'PUBLIC_CLIMB_BASELINE must be a full commit SHA' >&2; exit 1; }
candidate_sha=$(git rev-parse HEAD)
if [[ "$(git rev-parse --is-shallow-repository)" == true ]]; then
  git fetch --deepen=256 origin "$candidate_sha"
fi
if ! git cat-file -e "$baseline_sha^{commit}" 2>/dev/null; then git fetch origin "$baseline_sha"; fi
git merge-base --is-ancestor "$baseline_sha" "$candidate_sha" || { echo 'Baseline must be a reachable ancestor of candidate after deepening history' >&2; exit 1; }
git diff --quiet "$baseline_sha" "$candidate_sha" -- package.json pnpm-lock.yaml pnpm-workspace.yaml packages/web/package.json || {
  echo 'Comparison requires identical dependency manifests and lockfile' >&2; exit 1;
}
vp exec node --input-type=module - "$log_dir/paired-measurements.json" "$baseline_sha" "$candidate_sha" <<'NODE'
import { writeFileSync } from 'node:fs';
writeFileSync(process.argv[2], JSON.stringify({ status: 'baseline-build-pending', baselineSha: process.argv[3], candidateSha: process.argv[4], samples: [] }, null, 2));
NODE
baseline_runtime_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/public-web-baseline-XXXXXXXX")
restore_comparison_source() {
  if [[ "$(git rev-parse HEAD)" != "$candidate_sha" ]]; then git checkout --detach "$candidate_sha"; fi
}
trap 'restore_comparison_source; cleanup; if [[ -n "${baseline_runtime_dir:-}" ]]; then rm -rf -- "$baseline_runtime_dir"; fi' EXIT
git diff --quiet && git diff --cached --quiet || { echo 'Refusing baseline switch with modified tracked source' >&2; exit 1; }
# The running shell owns this script; the candidate source is restored before any measurement.
git checkout --detach "$baseline_sha"
rm -rf -- packages/web/.next
(cd packages/web && BOARDSESH_BUILD_RELEASE="$baseline_sha" vp exec next build) >"$log_dir/baseline-build.log" 2>&1 || {
  tail -60 "$log_dir/baseline-build.log" >&2; exit 1;
}
rsync -a --exclude='.env*' --exclude='.next/cache' packages/web/.next/standalone/ "$baseline_runtime_dir/"
rsync -a packages/web/.next/static/ "$baseline_runtime_dir/packages/web/.next/static/"
rsync -a packages/web/public/ "$baseline_runtime_dir/packages/web/public/"
restore_comparison_source
vp exec tsx packages/web/scripts/export-climb-streaming-boards.ts "$log_dir/streaming-boards.json" --ensure-isolated-fixture
export PLAYWRIGHT_CLIMB_STREAMING_BOARDS="$log_dir/streaming-boards.json"
vp exec tsx packages/web/scripts/measure-public-climb-comparison.ts \
  "$baseline_runtime_dir/packages/web" "$web_dir" "$baseline_sha" "$candidate_sha" "$log_dir/paired-measurements.json"
# Caller may now run the candidate-only delayed-response smoke against its saved runtime.
