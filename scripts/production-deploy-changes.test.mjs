import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  classifyChangedFiles,
  createCliGit,
  determineProductionDeployChanges,
  formatGitHubOutputs,
  selectLatestSuccessfulPriorRun,
  summariseTargets,
} from './production-deploy-changes.mjs';

const BASE_SHA = '1111111111111111111111111111111111111111';
const HEAD_SHA = '2222222222222222222222222222222222222222';

void test('docs-only edits deploy docs without rebuilding either application or the backend', () => {
  for (const filePath of [
    'packages/docs/content/docs/help/index.mdx',
    'packages/docs/app/layout.tsx',
    'deploy/docs-subdomain/functions/index.ts',
    'deploy/docs-subdomain/_headers',
    'deploy/docs-subdomain/_redirects',
    'deploy/docs-subdomain/_routes.json',
    '.github/workflows/docs-pages-provision.yml',
  ]) {
    assert.deepEqual(
      classifyChangedFiles([filePath]),
      {
        web: false,
        backend: false,
        app: false,
        ota: false,
        cloudflare: false,
        staticAssets: false,
        docs: true,
      },
      filePath,
    );
  }
});

void test('Pages provisioning changes repair Docs and DNS without deploying either application', () => {
  assert.deepEqual(classifyChangedFiles(['scripts/ensure-docs-pages.mjs']), {
    web: false,
    backend: false,
    app: false,
    ota: false,
    cloudflare: true,
    staticAssets: false,
    docs: true,
  });
});

void test('docs media uploads before docs deploys without rebuilding either application', () => {
  for (const filename of ['preview.webp', 'gesture.mp4', 'gesture.webm']) {
    assert.deepEqual(classifyChangedFiles([`packages/docs/media/images/help/${filename}`]), {
      web: false,
      backend: false,
      app: false,
      ota: false,
      cloudflare: false,
      staticAssets: true,
      docs: true,
    });
  }
  assert.equal(classifyChangedFiles(['packages/docs/media/raw.mov']).staticAssets, false);
});

void test('docs rebuilds for its shared content, brand, schema and dependency inputs', () => {
  for (const filePath of [
    'packages/shared/docs-links/src/index.mjs',
    'packages/shared/developer-docs/src/index.ts',
    'packages/shared/auth-protocol/src/index.ts',
    'packages/shared/graphql/src/index.ts',
    'packages/shared/i18n/locales/de/marketing.json',
    'packages/shared/velvet-tokens/src/index.ts',
    'packages/shared/static-assets/src/generated/shell.ts',
    'packages/shared/store-links/src/index.ts',
    'packages/shared/web-api-docs/src/index.ts',
    'packages/shared/public-api/src/index.ts',
    'packages/shared-schema/src/schema.ts',
    'packages/web/app/favicon.ico',
    'packages/web/public/icons/apple-touch-icon.png',
    'packages/web/public/brand/boardsesh-mark.webp',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'vite.config.ts',
  ]) {
    assert.equal(classifyChangedFiles([filePath]).docs, true, filePath);
  }
});

function runsPayload(workflowRuns) {
  return { workflow_runs: workflowRuns };
}

function successfulRun(id, headSha = BASE_SHA) {
  return { id, status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: headSha };
}

function validGit(changedFiles = []) {
  return {
    commitExists: () => true,
    isAncestor: () => true,
    changedFiles: () => changedFiles,
  };
}

void test('moving app code into the backend rebuilds both app targets', (context) => {
  const repoRoot = mkdtempSync(join(tmpdir(), 'boardsesh-production-deploy-changes-'));
  context.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  const git = (args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'user.name=Boardsesh tests',
        '-c',
        'user.email=tests@boardsesh.invalid',
        ...args,
      ],
      { cwd: repoRoot, encoding: 'utf8' },
    ).trim();
  const sourcePath = 'packages/mobile/src/session.ts';
  const destinationPath = 'packages/backend/src/session.ts';

  git(['init', '--quiet']);
  git(['config', 'diff.renames', 'true']);
  mkdirSync(dirname(join(repoRoot, sourcePath)), { recursive: true });
  writeFileSync(join(repoRoot, sourcePath), 'export const sessionLabel = "Ready to climb";\n');
  git(['add', '.']);
  git(['commit', '--quiet', '-m', 'Add app session module']);
  const baseSha = git(['rev-parse', 'HEAD']);
  mkdirSync(dirname(join(repoRoot, destinationPath)), { recursive: true });
  git(['mv', sourcePath, destinationPath]);
  git(['commit', '--quiet', '-m', 'Move session module into backend']);
  const headSha = git(['rev-parse', 'HEAD']);

  // This is a real rename; name-only without --no-renames loses the app path.
  assert.equal(git(['diff', '--name-only', baseSha, headSha]), destinationPath);
  const changedPaths = createCliGit({ cwd: repoRoot }).changedFiles(baseSha, headSha);
  assert.deepEqual(new Set(changedPaths), new Set([sourcePath, destinationPath]));
  const targets = classifyChangedFiles(changedPaths);
  assert.equal(targets.app, true);
  assert.equal(targets.ota, true);
});

void test('selects the newest successful prior run and skips unfinished ones', () => {
  const selected = selectLatestSuccessfulPriorRun(
    runsPayload([
      { id: 30, conclusion: null, head_sha: HEAD_SHA },
      { id: 29, conclusion: 'failure', head_sha: '3333333333333333333333333333333333333333' },
      successfulRun(28),
      successfulRun(27, '4444444444444444444444444444444444444444'),
    ]),
    { currentRunId: '30' },
  );

  assert.equal(selected?.id, 28);
  assert.equal(selected?.head_sha, BASE_SHA);
});

void test('excludes the current run ID while allowing a prior successful run at the same SHA', () => {
  const selected = selectLatestSuccessfulPriorRun(
    runsPayload([successfulRun(42, HEAD_SHA), successfulRun(41, HEAD_SHA)]),
    { currentRunId: '42' },
  );

  assert.equal(selected?.id, 41);
  assert.equal(selected?.head_sha, HEAD_SHA);
});

void test('ignores incomplete runs and malformed head SHAs from the Actions response', () => {
  const selected = selectLatestSuccessfulPriorRun(
    runsPayload([
      { ...successfulRun(44), status: 'in_progress' },
      successfulRun(43, `${BASE_SHA}\nbackend=true`),
      successfulRun(42),
    ]),
  );

  assert.equal(selected?.id, 42);
  assert.equal(selected?.head_sha, BASE_SHA);
});

void test('selects the highest successful run id when GitHub lists an old run first', () => {
  // Runs 41618818054 and 41650355602 (2026-11-03) were handed months-old
  // successes ahead of the newer ones and deployed against a June baseline.
  const selected = selectLatestSuccessfulPriorRun(
    runsPayload([
      successfulRun(27_346_151_418, '5555555555555555555555555555555555555555'),
      successfulRun(41_637_508_448),
      successfulRun(36_239_433_703, '6666666666666666666666666666666666666666'),
    ]),
    { currentRunId: '41650355602' },
  );

  assert.equal(selected?.id, 41_637_508_448);
  assert.equal(selected?.head_sha, BASE_SHA);
});

void test('ignores successful runs from branches other than main', () => {
  const selected = selectLatestSuccessfulPriorRun(
    runsPayload([{ ...successfulRun(50, HEAD_SHA), head_branch: 'fix/manual-dispatch' }, successfulRun(49)]),
  );

  assert.equal(selected?.id, 49);
});

void test('ignores runs whose id is not a positive integer', () => {
  const selected = selectLatestSuccessfulPriorRun(
    runsPayload([{ ...successfulRun(60), id: '61' }, { ...successfulRun(60), id: Number.NaN }, successfulRun(59)]),
  );

  assert.equal(selected?.id, 59);
});

void test('the workflow reads the plain run listing, not the search-backed filters', () => {
  const workflow = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../.github/workflows/production-deploy.yml'),
    'utf8',
  );
  const listing = workflow.match(/actions\/workflows\/production-deploy\.yml\/runs\?[^"]*/)?.[0] ?? '';

  assert.equal(listing, 'actions/workflows/production-deploy.yml/runs?per_page=100');
});

void test('classifies changed paths with the production workflow semantics', () => {
  assert.equal(classifyChangedFiles(['scripts/mobile-ota-unreleased-native.ts']).ota, true);
  assert.equal(classifyChangedFiles(['packages/mobile/src/data/changelog.generated.json']).ota, false);
  assert.equal(classifyChangedFiles(['packages/mobile/src/data/changelog.generated.json']).backend, false);
  // The Expo web export bundles What's New, so app.boardsesh.com still picks it up.
  assert.equal(classifyChangedFiles(['packages/mobile/src/data/changelog.generated.json']).app, true);
  assert.deepEqual(classifyChangedFiles(['docs/deployments.md']), {
    web: false,
    backend: false,
    app: false,
    ota: false,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  });
  assert.deepEqual(classifyChangedFiles(['packages/backend/src/index.ts']), {
    web: true,
    backend: true,
    app: false,
    ota: false,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  });
  assert.deepEqual(classifyChangedFiles(['packages/mobile/app/index.tsx']), {
    web: false,
    backend: true,
    app: true,
    ota: true,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  });
  assert.deepEqual(classifyChangedFiles(['packages/shared-schema/src/schema.ts']), {
    web: true,
    backend: true,
    app: true,
    ota: true,
    cloudflare: false,
    staticAssets: false,
    docs: true,
  });
  assert.deepEqual(classifyChangedFiles(['scripts/production-backend-smoke.mjs']), {
    web: false,
    backend: true,
    app: false,
    ota: false,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  });
  assert.deepEqual(classifyChangedFiles(['scripts/production-backend-smoke.test.mjs']), {
    web: false,
    backend: false,
    app: false,
    ota: false,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  });
});

void test('the deploy watchdog never queues a deploy of its own', () => {
  // It is a scheduled janitor for the concurrency group, not shipped code.
  for (const filePath of [
    '.github/workflows/production-deploy-watchdog.yml',
    'scripts/production-deploy-watchdog.mjs',
    'scripts/production-deploy-watchdog.test.mjs',
  ]) {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: false,
      backend: false,
      app: false,
      ota: false,
      cloudflare: false,
      staticAssets: false,
      docs: false,
    });
  }
});

void test('app and OTA builds skip backend changes with only shared tests or QA recordings', () => {
  const targets = classifyChangedFiles([
    'packages/backend/src/graphql/resolvers/queue.ts',
    'packages/db/src/schema/app/queue.ts',
    'packages/shared/queue/src/__tests__/reducer.test.ts',
    'packages/mobile/.maestro/queue.yaml',
    'packages/mobile/screenshot-fixtures/GetBoard/recording.json',
    'packages/mobile/docs/session.md',
  ]);

  assert.equal(targets.backend, true);
  assert.equal(targets.web, true);
  assert.equal(targets.app, false);
  assert.equal(targets.ota, false);
});

void test('frozen browser QA changes stage a new source without rebuilding the browser app', () => {
  for (const filePath of ['packages/web/e2e/expo-web/smoke.spec.ts', 'packages/web/e2e/expo-web/desktop.spec.ts']) {
    const targets = classifyChangedFiles([filePath]);
    assert.equal(targets.ota, true, filePath);
    assert.equal(targets.app, false, filePath);
  }
  assert.equal(classifyChangedFiles(['packages/web/e2e/auth.spec.ts']).ota, false);
  assert.equal(classifyChangedFiles(['packages/shared/queue/src/__tests__/reducer.test.ts']).ota, false);
});

void test('browser-only app changes export the browser app without staging an OTA', () => {
  for (const filePath of [
    'packages/mobile/src/components/climb-row.web.tsx',
    'packages/mobile/src/web-shims/bottom-sheet.tsx',
    'packages/mobile/web-runtime/pnpm-lock.yaml',
    'packages/mobile/public/index.html',
  ]) {
    const targets = classifyChangedFiles([filePath]);
    assert.equal(targets.app, true, filePath);
    assert.equal(targets.ota, false, filePath);
  }
});

void test('shared schemas and dependency files still stage both app targets', () => {
  for (const filePath of [
    'packages/shared-schema/src/generated/types.ts',
    'packages/shared/graphql/src/generated/graphql.ts',
    'pnpm-lock.yaml',
    'packages/web/public/images/kilter/product_sizes_layouts_sets/36-1.webp',
    'scripts/lib/app-build-inputs.mjs',
  ]) {
    const targets = classifyChangedFiles([filePath]);
    assert.equal(targets.app, true, filePath);
    assert.equal(targets.ota, true, filePath);
  }
});

void test('a watchdog file alongside real code still deploys the real code', () => {
  // The skip is per-file, not per-changeset: a commit touching both must still
  // deploy what it changed, or the exclusion would swallow a real release.
  //
  // The backend path also sets web:true, which looks odd on its own. That is
  // isWebAffecting's pre-existing shape, not something this test introduces: it
  // is a denylist (mobile/, docs/, *.md and two scripts are excluded) so
  // anything else counts as web-affecting. www imports shared packages, so
  // erring toward a web deploy is the safe direction.
  assert.deepEqual(classifyChangedFiles(['scripts/production-deploy-watchdog.mjs', 'packages/backend/src/index.ts']), {
    web: true,
    backend: true,
    app: false,
    ota: false,
    cloudflare: false,
    staticAssets: false,
    docs: false,
  });
  assert.deepEqual(
    classifyChangedFiles(['.github/workflows/production-deploy-watchdog.yml', 'packages/mobile/app/index.tsx']),
    { web: false, backend: true, app: true, ota: true, cloudflare: false, staticAssets: false, docs: false },
  );
});

void test('treats the production workflow and its detector as affecting every target', () => {
  for (const filePath of ['.github/workflows/production-deploy.yml', 'scripts/production-deploy-changes.mjs']) {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: true,
      backend: true,
      app: true,
      ota: true,
      cloudflare: true,
      staticAssets: true,
      docs: true,
    });
  }
});

void test('keeps production deploy unit tests CI-only', () => {
  for (const filePath of [
    'scripts/__tests__/docker-build-release-stamp.test.ts',
    // Reads production-deploy.yml as text to pin the verify-serial-plan wiring
    // (#5352); runs in CI's deploy-config guard step and ships nothing.
    'scripts/__tests__/production-deploy-serial-plan.test.ts',
    'scripts/production-backend-smoke.test.mjs',
    'scripts/production-deploy-changes.test.mjs',
    // Both belong to the dual web deploy path. Neither is shipped code — the
    // resolver test is pure argument parsing and the smoke test never runs
    // against production — so editing one must not queue a deploy of its own.
    'scripts/production-web-deploy-targets.test.mjs',
    'scripts/railway-deployment-rollback.test.mjs',
    'scripts/railway-deployment-status.test.mjs',
    'scripts/production-smoke.test.ts',
    'scripts/mobile-ota-promote.test.ts',
    'scripts/mobile-ota-unreleased-native.test.ts',
    'scripts/mobile-ota-schema-ready.test.mjs',
    'scripts/mobile-ota-stage-verify.test.ts',
  ]) {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: false,
      backend: false,
      app: false,
      ota: false,
      cloudflare: false,
      staticAssets: false,
      docs: false,
    });
  }
});

for (const filePath of [
  'scripts/__tests__/production-deploy-web-targets.test.ts',
  'scripts/__tests__/static-asset-deploy-origin.test.ts',
  'scripts/__tests__/future-deploy-contract.test.ts',
]) {
  void test(`keeps ${filePath} CI-only without an exact-path exception`, () => {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: false,
      backend: false,
      app: false,
      ota: false,
      cloudflare: false,
      staticAssets: false,
      docs: false,
    });
  });
}

void test('limits the script test exclusion to direct test filenames', () => {
  for (const filePath of [
    'scripts/__tests__/runtime.ts',
    'scripts/__tests__/fixture.test.ts.json',
    'scripts/__tests__/nested/fixture.test.ts',
    'nested/scripts/__tests__/fixture.test.ts',
    'scripts/lib/deploy-runtime.ts',
    'packages/web/app/page.tsx',
  ]) {
    assert.equal(classifyChangedFiles([filePath]).web, true, `${filePath} must remain web-affecting`);
  }
});

void test('script tests alongside runtime code still deploy the runtime targets', () => {
  for (const runtimePath of ['packages/backend/src/index.ts', 'packages/mobile/app/index.tsx']) {
    assert.deepEqual(
      classifyChangedFiles(['scripts/__tests__/future-deploy-contract.test.ts', runtimePath]),
      classifyChangedFiles([runtimePath]),
    );
  }
});

void test('script tests alongside deploy controls still affect every target', () => {
  for (const controlPath of ['.github/workflows/production-deploy.yml', 'scripts/production-deploy-changes.mjs']) {
    assert.deepEqual(classifyChangedFiles(['scripts/__tests__/future-deploy-contract.test.ts', controlPath]), {
      web: true,
      backend: true,
      app: true,
      ota: true,
      cloudflare: true,
      staticAssets: true,
      docs: true,
    });
  }
});

void test('limits Expo exports to the browser app and excludes comparison and reporting tools', () => {
  const webPage = 'packages/web/app/page.tsx';
  for (const path of ['scripts/deploy-timings.ts', '.github/workflows/expo-web-comparison.yml']) {
    assert.deepEqual(classifyChangedFiles([path]), classifyChangedFiles([]));
    assert.deepEqual(classifyChangedFiles([path, webPage]), classifyChangedFiles([webPage]));
  }
  for (const path of [
    'scripts/build-expo-web-export.sh',
    'scripts/lib/patch-expo-web-pwa-manifest.mjs',
    'scripts/lib/inspect-expo-web-export.mjs',
    'scripts/lib/prepare-expo-web-production.sh',
    'scripts/lib/verify-expo-web-production.sh',
  ]) {
    assert.deepEqual(classifyChangedFiles([path]), { ...classifyChangedFiles([]), app: true });
    assert.equal(classifyChangedFiles([path, 'packages/web/app/page.tsx']).web, true);
  }
  for (const filePath of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json']) {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: true,
      backend: true,
      app: true,
      ota: true,
      cloudflare: false,
      staticAssets: false,
      docs: true,
    });
  }

  assert.deepEqual(classifyChangedFiles(['patches/react-native-screens@4.26.2.patch']), {
    web: true,
    backend: false,
    app: true,
    ota: true,
    cloudflare: false,
    staticAssets: false,
    docs: true,
  });
});

void test('uses the shared app classifier for catalogue, WASM and hosting inputs', () => {
  for (const filePath of [
    'packages/web/public/images/kilter/product_sizes_layouts_sets/36-1.webp',
    'packages/board-constants/src/generated/boards.ts',
    'packages/board-renderer/wasm/src/lib.rs',
    'deploy/app-subdomain/robots.txt',
    'scripts/lib/expo-web-inputs.mjs',
    'scripts/lib/expo-web-preview-controller.cjs',
    '.github/workflows/expo-web-preview.yml',
  ]) {
    assert.equal(classifyChangedFiles([filePath]).app, true, filePath);
  }

  for (const filePath of [
    'packages/web/public/images/kilter/product_sizes_layouts_sets/36-1.png',
    'packages/mobile/README.md',
    'packages/shared/queue/src/__tests__/reducer.test.ts',
    'packages/shared-schema/src/schema.spec.ts',
    'deploy/app-subdomain/__tests__/headers.test.ts',
  ]) {
    assert.equal(classifyChangedFiles([filePath]).app, false, filePath);
  }
});

void test('publishes cataloged static images but excludes retained board PNG sources', () => {
  assert.equal(classifyChangedFiles(['packages/web/public/images/kilter/wall.webp']).staticAssets, true);
  assert.equal(classifyChangedFiles(['packages/web/public/images/kilter/wall.png']).staticAssets, false);
  assert.equal(classifyChangedFiles(['packages/web/public/videos/help/swipe.mp4']).staticAssets, true);
  assert.equal(classifyChangedFiles(['packages/web/public/videos/help/swipe.webm']).staticAssets, true);
  assert.equal(classifyChangedFiles(['packages/web/public/videos/help/raw.mov']).staticAssets, false);
  assert.equal(classifyChangedFiles(['packages/web/public/brand/boardsesh-mark.webp']).staticAssets, true);
  assert.equal(classifyChangedFiles(['packages/web/app/favicon.ico']).staticAssets, true);
  assert.equal(classifyChangedFiles(['scripts/upload-static-assets.ts']).staticAssets, true);
});

void test('names only files that exist, for every exact path the classifier matches', () => {
  // The classifier decides whether a commit deploys static assets by comparing
  // changed paths against literal strings. Nothing links those strings to the
  // repo, so deleting or renaming a file elsewhere leaves a clause that can
  // never fire again — and the deploy it used to trigger silently stops
  // happening. That is exactly how the brand mark went stale: the file became
  // `.webp` and this clause kept naming the `.png`.
  //
  // Only quoted paths with a file extension are checked. The directory-prefix
  // clauses (`startsWith`) and the bare script names are matched by shape
  // rather than identity and are covered by the assertions above.
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const classifier = readFileSync(join(repoRoot, 'scripts/production-deploy-changes.mjs'), 'utf8');
  const quotedPaths = [...classifier.matchAll(/filePath === '([^']+\.[A-Za-z0-9]+)'/g)].map((match) => match[1]);

  assert.ok(quotedPaths.length > 5, 'the classifier no longer compares exact paths the way this test reads it');

  const missing = quotedPaths.filter((filePath) => !existsSync(join(repoRoot, filePath)));

  assert.deepEqual(missing, [], `the classifier names files that do not exist: ${missing.join(', ')}`);
});

void test('treats every deployed Cloudflare Pages config file as app-affecting', () => {
  // Same failure mode as the patcher above, one directory over. These four are
  // the only files deploy-app-web copies into (or beside) the export, and each
  // decides what app.boardsesh.com serves: the SPA fallback, the cache/security
  // headers, which paths reach the Function, and the Function itself. A change
  // to any of them that does not fire deploy-app-web merges green and ships
  // nothing — the asset-404 Function in particular would sit in the repo
  // looking deployed while a missing chunk kept serving the HTML shell.
  for (const filePath of [
    'deploy/app-subdomain/_headers',
    'deploy/app-subdomain/_redirects',
    'deploy/app-subdomain/_routes.json',
    'deploy/app-subdomain/functions/_middleware.ts',
  ]) {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: true,
      backend: false,
      app: true,
      ota: false,
      cloudflare: false,
      staticAssets: false,
      docs: false,
    });
  }
});

void test('leaves the non-deployed files in deploy/app-subdomain out of the app deploy', () => {
  // The README, the tsconfig that only exists for type-aware lint, the vitest
  // project and its suites are never uploaded to Pages. Redeploying production
  // for a docs edit is pure noise, and treating the whole directory as
  // app-affecting is the easy mistake that causes it.
  for (const filePath of [
    'deploy/app-subdomain/README.md',
    'deploy/app-subdomain/tsconfig.json',
    'deploy/app-subdomain/vite.config.ts',
    'deploy/app-subdomain/__tests__/asset-404-middleware.test.ts',
  ]) {
    assert.equal(classifyChangedFiles([filePath]).app, false, `${filePath} must not trigger deploy-app-web`);
  }
});

void test('a Cloudflare zone-config change converges the edge without a web deploy', () => {
  // infra/cloudflare is desired edge state, not Next input: a cache rule or WAF
  // edit changes what Cloudflare does, and rebuilding www would prove nothing.
  // isWebAffecting is a denylist, so without the explicit exclusion every zone
  // edit would queue a full production web deploy for free.
  for (const filePath of [
    'infra/cloudflare/config.ts',
    'infra/cloudflare/plan.ts',
    'scripts/cloudflare-apply.ts',
    'scripts/cloudflare-apply.test.ts',
  ]) {
    assert.deepEqual(
      classifyChangedFiles([filePath]),
      { web: false, backend: false, app: false, ota: false, cloudflare: true, staticAssets: false, docs: false },
      `${filePath} must converge Cloudflare and nothing else`,
    );
  }
});

void test('a code change never drags the Cloudflare apply along with it', () => {
  // The converse guard. deploy-cloudflare talks to the live zone with a
  // production token; firing it on every packages/ commit would turn an
  // unrelated merge into an edge mutation.
  for (const filePath of ['packages/web/app/page.tsx', 'packages/backend/src/index.ts', 'pnpm-lock.yaml']) {
    assert.equal(classifyChangedFiles([filePath]).cloudflare, false, `${filePath} must not trigger deploy-cloudflare`);
  }
});

void test('routes every web deploy input at the web target and nothing else', () => {
  // The dual-deploy inputs. `railway.web.toml` and `Dockerfile.web` describe the
  // www container, `production-smoke.ts` verifies it after the deploy, and the
  // resolver decides which deployer runs — none of them touch the backend image,
  // so none may drag a backend redeploy along.
  for (const filePath of [
    'railway.web.toml',
    'Dockerfile.web',
    'scripts/production-smoke.ts',
    'scripts/production-web-deploy-targets.mjs',
  ]) {
    assert.deepEqual(
      classifyChangedFiles([filePath]),
      { web: true, backend: false, app: false, ota: false, cloudflare: false, staticAssets: false, docs: false },
      filePath,
    );
  }
});

void test('the shared Railway deployment controls deploy both services', () => {
  // It is the backend's promote path as well as the web's, so an edit to it has
  // to redeploy the backend too — the failure it prevents is a broken poll or
  // rollback shipping to production behind a web-only change.
  for (const filePath of [
    '.github/actions/railway-redeploy/action.yml',
    '.github/actions/railway-redeploy/README.md',
    '.github/actions/railway-rollback/action.yml',
    'scripts/railway-deployment-rollback.mjs',
    'scripts/railway-deployment-status.mjs',
  ]) {
    assert.deepEqual(
      classifyChangedFiles([filePath]),
      // A .md file is never web-affecting, but it is still part of the action.
      {
        web: !filePath.endsWith('.md'),
        backend: true,
        app: false,
        ota: false,
        cloudflare: false,
        staticAssets: false,
        docs: false,
      },
      filePath,
    );
  }
});

void test('keeps every backend build and runtime control path backend-affecting', () => {
  for (const filePath of [
    'Dockerfile.backend',
    'railway.toml',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'package.json',
  ]) {
    const isRootInstallInput = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json'].includes(filePath);
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: true,
      backend: true,
      app: isRootInstallInput,
      ota: isRootInstallInput,
      cloudflare: false,
      staticAssets: false,
      docs: isRootInstallInput,
    });
  }
});

void test('manual dispatch builds every target when history is unavailable', () => {
  const result = determineProductionDeployChanges({
    eventName: 'workflow_dispatch',
    headSha: '',
    runsPayload: null,
    git: null,
  });

  assert.deepEqual(
    {
      web: result.web,
      backend: result.backend,
      app: result.app,
      cloudflare: result.cloudflare,
      fullBuild: result.fullBuild,
    },
    { web: true, backend: true, app: true, cloudflare: true, fullBuild: true },
  );
  assert.equal(result.reason, 'workflow_dispatch');
});

void test('manual recovery retains its validated deployment range while building every target', () => {
  const result = determineProductionDeployChanges({
    eventName: 'workflow_dispatch',
    headSha: HEAD_SHA,
    currentRunId: '30',
    runsPayload: runsPayload([successfulRun(29)]),
    git: {
      ...validGit(),
      changedFiles() {
        assert.fail('a manual full build does not need a path diff');
      },
    },
  });
  assert.equal(result.deploymentBaseSha, BASE_SHA);
  assert.equal(result.fullBuild, true);
  assert.equal(result.reason, 'workflow_dispatch');
  assert.deepEqual(
    [result.web, result.backend, result.app, result.ota, result.cloudflare, result.staticAssets],
    [true, true, true, true, true, true],
  );
});

void test('missing or malformed Actions history falls back to a full build', () => {
  for (const payload of [null, {}, { workflow_runs: 'not-an-array' }, runsPayload([])]) {
    const result = determineProductionDeployChanges({
      eventName: 'push',
      headSha: HEAD_SHA,
      runsPayload: payload,
      git: validGit(),
    });
    assert.equal(result.fullBuild, true);
    assert.deepEqual([result.web, result.backend, result.app], [true, true, true]);
  }
});

void test('an invalid current head SHA falls back without writing it as the deployment baseline', () => {
  const result = determineProductionDeployChanges({
    eventName: 'push',
    headSha: `${HEAD_SHA}\napp=true`,
    runsPayload: runsPayload([successfulRun(20)]),
    git: validGit(),
  });

  assert.equal(result.reason, 'missing-or-invalid-head-sha');
  assert.equal(result.deploymentBaseSha, '');
  assert.deepEqual([result.web, result.backend, result.app], [true, true, true]);
});

void test('an unreachable baseline or head falls back to a full build', () => {
  for (const unreachableSha of [BASE_SHA, HEAD_SHA]) {
    const checkedShas = [];
    const result = determineProductionDeployChanges({
      eventName: 'push',
      headSha: HEAD_SHA,
      runsPayload: runsPayload([successfulRun(20)]),
      git: {
        ...validGit(),
        commitExists(commitSha) {
          checkedShas.push(commitSha);
          return commitSha !== unreachableSha;
        },
      },
    });

    assert.deepEqual(checkedShas, unreachableSha === BASE_SHA ? [BASE_SHA] : [BASE_SHA, HEAD_SHA]);
    assert.equal(result.reason, 'unreachable-baseline-or-head');
    assert.equal(result.fullBuild, true);
  }
});

void test('a baseline outside the current history falls back to a full build', () => {
  const result = determineProductionDeployChanges({
    eventName: 'push',
    headSha: HEAD_SHA,
    runsPayload: runsPayload([successfulRun(20)]),
    git: { ...validGit(), isAncestor: () => false },
  });

  assert.equal(result.reason, 'baseline-is-not-an-ancestor');
  assert.deepEqual([result.web, result.backend, result.app], [true, true, true]);
});

void test('compares the successful deployment baseline through the current head', () => {
  const calls = [];
  const result = determineProductionDeployChanges({
    eventName: 'push',
    headSha: HEAD_SHA,
    currentRunId: '21',
    runsPayload: runsPayload([successfulRun(20)]),
    git: {
      commitExists(commitSha) {
        calls.push(['exists', commitSha]);
        return true;
      },
      isAncestor(baseSha, headSha) {
        calls.push(['ancestor', baseSha, headSha]);
        return true;
      },
      changedFiles(baseSha, headSha) {
        calls.push(['diff', baseSha, headSha]);
        return ['packages/backend/src/index.ts'];
      },
    },
  });

  assert.equal(result.deploymentBaseSha, BASE_SHA);
  assert.equal(result.fullBuild, false);
  assert.deepEqual([result.web, result.backend, result.app], [true, true, false]);
  assert.deepEqual(calls, [
    ['exists', BASE_SHA],
    ['exists', HEAD_SHA],
    ['ancestor', BASE_SHA, HEAD_SHA],
    ['diff', BASE_SHA, HEAD_SHA],
  ]);
  assert.equal(
    formatGitHubOutputs(result),
    `web=true\nbackend=true\napp=false\nota=false\ncloudflare=false\nstatic_assets=false\ndocs=false\ndeployment_base_sha=${BASE_SHA}`,
  );
});

void test('a git comparison error falls back to a full build', () => {
  const result = determineProductionDeployChanges({
    eventName: 'push',
    headSha: HEAD_SHA,
    runsPayload: runsPayload([successfulRun(20)]),
    git: {
      ...validGit(),
      changedFiles() {
        throw new Error('git diff failed');
      },
    },
  });

  assert.equal(result.fullBuild, true);
  assert.deepEqual([result.web, result.backend, result.app], [true, true, true]);
});

void test('the human-readable summary names every target the outputs do', () => {
  // These drifted once already: `cloudflare` was added to the GITHUB_OUTPUT
  // block but not to the log line, so the deploy log could not say whether the
  // Cloudflare apply had been targeted. Deriving one from the other makes that
  // impossible, and this pins it.
  const result = determineProductionDeployChanges({
    eventName: 'workflow_dispatch',
    headSha: '',
    runsPayload: null,
    git: null,
  });

  const summary = summariseTargets(result);
  for (const target of ['web', 'backend', 'app', 'cloudflare', 'docs']) {
    assert.ok(summary.includes(`${target}=`), `summary must name ${target}: ${summary}`);
  }
  // And it must not leak the base sha, which the caller prints separately.
  assert.ok(!summary.includes('deployment_base_sha'), summary);
});
void test('deploys web and Cloudflare for each shared request policy', () => {
  for (const policy of ['crawler-policy', 'marketing-page-cache']) {
    const targets = classifyChangedFiles(['packages/web/app/lib/' + policy + '.ts']);
    assert.ok(targets.web && targets.cloudflare, policy);
  }
});

void test('the OTA ownership switch converges the tunnel DNS without rebuilding apps', () => {
  for (const filePath of ['infra/ota/hosting.json', 'infra/ota/server.ts']) {
    assert.deepEqual(classifyChangedFiles([filePath]), {
      web: false,
      backend: false,
      app: false,
      ota: false,
      cloudflare: true,
      staticAssets: false,
      docs: false,
    });
  }
});
