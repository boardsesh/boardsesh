import { defineConfig } from 'vite-plus';

const shellQuote = (filePath: string) => `'${filePath.replaceAll("'", "'\\''")}'`;
const isGeneratedFile = (filePath: string) =>
  filePath.includes('/generated/') ||
  filePath.includes('packages/board-renderer/wasm/pkg/') ||
  filePath.endsWith('packages/mobile/public/wasm/board_renderer_wasm.js') ||
  filePath.endsWith('packages/web/public/wasm/board_renderer_wasm.js');
// Shipped SQLite definitions preserve their recorded bytes. Validate this file
// without letting the staged formatter rewrite historical migration content.
const isHistoricalMigrationSource = (filePath: string) =>
  filePath.endsWith('/packages/shared/offline-sync/src/db/migrations.ts') ||
  filePath === 'packages/shared/offline-sync/src/db/migrations.ts';
// board-controller is a vendored minified bundle — re-formatting it
// in the pre-commit hook produces noisy diffs (Prettier rewraps long
// minified lines) every time someone stages an unrelated file
// elsewhere in the repo and the hook walks the working tree. Match
// the lint + fmt ignore below so the three stay consistent.
const isVendoredBundle = (filePath: string) => filePath.includes('/board-controller/');

export default defineConfig({
  fmt: {
    singleQuote: true,
    semi: true,
    trailingComma: 'all',
    // board-controller is a vendored third-party minified bundle —
    // formatting it produces noise diffs every time `vp check --fix`
    // runs without changing what ships, and the linter already ignores
    // the same path. Keep them in lock-step.
    // CHANGELOG.md is generated (and owned/pushed) by the mobile OTA pipeline
    // from PR Release Notes — never hand-format it, or the bot's output and a
    // formatted copy would drift (and the push-to-main `vp check` would flag it).
    // NOTE: files ignored by NAME (e.g. *.generated.json like
    // packages/mobile/src/data/changelog.generated.json) or by nested dir
    // (drizzle/meta/) live in .prettierignore — this `ignore` glob list does not
    // reliably match those forms in `vp check`, but .prettierignore does.
    //
    // Markdown is not formatted at all. The formatter rewrites emphasis spans,
    // and its pairing does not follow CommonMark's intraword-underscore rule:
    // on docs/backend/websocket-implementation.md it paired the `_` inside the bare
    // identifier `NOT_FOUND` with a later `_signed-in_` and emitted
    // `NOT*FOUND` + `\_signed-in*`, silently corrupting an identifier in prose.
    // Reproducible on every run. Prose gains little from auto-formatting and
    // has content the formatter can get wrong, so `.md` is out of scope —
    // mirrored in .prettierignore because a full-repo `vp check` only honours
    // that file for some path forms.
    // ml/holds writes its JSON artefacts from Python (`json.dumps(indent=2)` in
    // eval.py and the data/ scripts), so a formatted copy would be undone by the
    // next regeneration and re-red CI. Mirrored in .prettierignore.
    // The hold-detection parity fixtures are written by the same Python
    // (`packages/shared/hold-detection/scripts/capture-fixture-outputs.py`,
    // `json.dumps(indent=2)`), for the same reason: a formatted copy would be
    // undone by the next regeneration and re-red CI. Mirrored in .prettierignore.
    ignore: [
      'design/**',
      '**/generated/**',
      'packages/board-renderer/wasm/pkg/**',
      'packages/mobile/public/wasm/board_renderer_wasm.js',
      'packages/web/public/wasm/board_renderer_wasm.js',
      'docs/quantum-board-geometry/catalogue-snapshot.json',
      '**/board-controller/**',
      'CHANGELOG.md',
      '**/*.md',
      '**/*.mdx',
      'ml/holds/**/*.json',
      'packages/shared/hold-detection/src/__tests__/fixtures/*.json',
    ],
  },
  lint: {
    jsPlugins: ['./scripts/lint/readable-ternaries.ts'],
    // Keep this list in lock-step with `ignorePatterns` in .oxlintrc.json.
    // `vp check` — the pre-commit hook and CI's only linter — reads THIS block,
    // not .oxlintrc.json (see issue #4548), so the two drifted: main's full-repo
    // pass was type-aware-linting embedded firmware scripts and design/ that
    // .oxlintrc.json excludes and that no PR ever linted. board-controller is a
    // vendored minified bundle; embedded/ is ESP firmware helper scripts;
    // design/, **/generated/** and the drizzle SQL journal are generated or
    // hand-off artefacts nobody edits to satisfy a linter. Matches the fmt
    // ignore list above.
    ignorePatterns: [
      'packages/docs/.source/**',
      'packages/docs/public/**',
      '**/board-controller/**',
      'embedded/**',
      'design/**',
      '**/generated/**',
      'packages/board-renderer/wasm/pkg/**',
      'packages/mobile/public/wasm/board_renderer_wasm.js',
      'packages/web/public/wasm/board_renderer_wasm.js',
      'packages/db/drizzle/**',
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      'eslint/no-nested-ternary': 'error',
      'boardsesh/readable-ternary': 'error',
      // Catch unmemoized React context values (the inline `value={{ ... }}`
      // anti-pattern that re-renders every consumer). Warn repo-wide so the
      // pre-existing web/test violations don't fail CI; promoted to `error` for
      // the mobile + shared-react surfaces below. See docs/mobile/react-native-performance.md.
      //
      // NOTE: vite-plus's bundled linter (@oxlint/plugins) does not currently
      // *execute* these two off-by-default `react/*` rules — they show in
      // `vp lint --rules` but never fire — so this is editor/raw-oxlint
      // enforcement + a forward-looking guard, not CI enforcement today. The
      // two mobile providers were fixed by hand to satisfy it.
      'react/jsx-no-constructed-context-values': 'warn',
      // Index keys defeat list reconciliation when rows reorder. Low-noise warn.
      'react/no-array-index-key': 'warn',
      curly: ['error', 'all'],
    },
    overrides: [
      {
        files: ['packages/mobile/**/*.{ts,tsx}', 'packages/shared/**/*.{ts,tsx}'],
        rules: {
          'react/jsx-no-constructed-context-values': 'error',
          // Hermes ships an incomplete Intl: RelativeTimeFormat and ListFormat
          // are missing on device, so any use crashes mobile release builds
          // while tests pass on Node's full Intl (see the drafts-list crash).
          // Use dayjs relativeTime via @boardsesh/profile-stats instead.
          'no-restricted-properties': [
            'error',
            {
              object: 'Intl',
              property: 'RelativeTimeFormat',
              message:
                'Hermes does not implement Intl.RelativeTimeFormat — crashes mobile release builds. Use dayjs relativeTime via @boardsesh/profile-stats.',
            },
            {
              object: 'Intl',
              property: 'ListFormat',
              message:
                'Hermes does not implement Intl.ListFormat — crashes mobile release builds. Join the parts manually or via i18n.',
            },
            {
              object: 'Linking',
              property: 'openSettings',
              message:
                "Linking.openSettings() does not exist in the Expo web runtime (react-native-web's Linking has no such method) — it throws on app.boardsesh.com. Use openAppSettings() from src/lib/open-app-settings, which Platform-gates and never throws.",
            },
          ],
        },
      },
      {
        files: ['packages/backend/src/**/*.ts'],
        rules: {
          'no-console': 'error',
        },
      },
      {
        files: ['packages/backend/src/__tests__/**/*.ts', 'packages/backend/src/**/*.test.ts'],
        rules: {
          'no-console': ['error', { allow: ['warn', 'error', 'info'] }],
        },
      },
    ],
  },
  test: {
    // Preserve mock history from setup and beforeAll when upgrading from Vitest 4.
    clearMocks: false,
    // Keep project Vite servers separate, matching the previous runner.
    sharedViteServer: false,
    projects: [
      './packages/mcp/vite.config.ts',
      './packages/web/vite.config.ts',
      './packages/docs/vite.config.ts',
      './deploy/docs-subdomain/vite.config.ts',
      './packages/shared/docs-links/vite.config.ts',
      './packages/shared/web-api-docs/vite.config.ts',
      './packages/shared/developer-docs/vite.config.ts',
      './packages/shared/store-links/vite.config.ts',
      './packages/backend/vite.config.ts',
      './packages/backend/vite.serial.config.ts',
      './packages/moonboard-ocr/vite.config.ts',
      './packages/board-constants/vite.config.ts',
      './packages/aurora-sync/vite.config.ts',
      './packages/kilter-sync/vite.config.ts',
      './packages/location-sync/vite.config.ts',
      './packages/moonboard-sync/vite.config.ts',
      './packages/quantum-sync/vite.config.ts',
      './packages/sync-runtime/vite.config.ts',
      './packages/scheduler/vite.config.ts',
      './packages/hold-detector/vite.config.ts',
      './packages/crypto/vite.config.ts',
      './packages/shared/ble-protocol/vite.config.ts',
      './packages/shared/ble-core/vite.config.ts',
      './packages/shared/aurora-ble-protocol/vite.config.ts',
      './packages/shared/kilter-ble-protocol/vite.config.ts',
      './packages/shared/moonboard-ble-protocol/vite.config.ts',
      './packages/shared/quantum-ble-protocol/vite.config.ts',
      './packages/shared/woods-ble-protocol/vite.config.ts',
      './packages/shared/board-config/vite.config.ts',
      './packages/shared/board-art-geometry/vite.config.ts',
      './packages/shared/hold-detection/vite.config.ts',
      './packages/shared/spray-wall-geometry/vite.config.ts',
      './packages/shared/board-look/vite.config.ts',
      './packages/shared/board-render/vite.config.ts',
      './packages/shared/frosted-bokeh/vite.config.ts',
      './packages/shared/velvet-tokens/vite.config.ts',
      './packages/shared/text-redaction/vite.config.ts',
      './packages/shared/pr-body/vite.config.ts',
      './packages/shared/board-react/vite.config.ts',
      './packages/shared/create-climb-react/vite.config.ts',
      './packages/shared/queue/vite.config.ts',
      './packages/shared/led-controller/vite.config.ts',
      './packages/shared/wled-ble-protocol/vite.config.ts',
      './packages/shared/privacy/vite.config.ts',
      './packages/shared/offline-sync/vite.config.ts',
      './packages/shared/logbook/vite.config.ts',
      './packages/shared/queue-runtime/vite.config.ts',
      './packages/shared/board-presence/vite.config.ts',
      './packages/shared/board-presence-react/vite.config.ts',
      './packages/shared/queue-react/vite.config.ts',
      './packages/shared/playlists-react/vite.config.ts',
      './packages/shared/party-profile/vite.config.ts',
      './packages/shared/watch-pairing/vite.config.ts',
      './packages/shared/auth-protocol/vite.config.ts',
      './packages/shared/analytics/vite.config.ts',
      './packages/shared/climb-actions/vite.config.ts',
      './packages/shared/key-value-storage/vite.config.ts',
      './packages/shared/play-view/vite.config.ts',
      './packages/shared/playback-react/vite.config.ts',
      './packages/shared/profile-stats/vite.config.ts',
      './packages/shared/session-inference/vite.config.ts',
      './packages/shared/playlist-generator/vite.config.ts',
      './packages/shared/workout-summary/vite.config.ts',
      './packages/shared/new-benchmarks/vite.config.ts',
      './packages/shared/playlist-covers/vite.config.ts',
      './packages/shared/connected-apps/vite.config.ts',
      './packages/shared/climb-filters/vite.config.ts',
      './packages/shared/board-layers/vite.config.ts',
      './packages/shared/gym-filters/vite.config.ts',
      './packages/shared/community-roles/vite.config.ts',
      './packages/shared/consent/vite.config.ts',
      './packages/shared/gym-claim/vite.config.ts',
      './packages/shared/directory-moderation/vite.config.ts',
      './packages/shared/public-api/vite.config.ts',
      './packages/shared/kiosk/vite.config.ts',
      './packages/shared/i18n/vite.config.ts',
      './packages/shared/graphql/vite.config.ts',
      './packages/shared/graphql-client/vite.config.ts',
      './packages/shared/email/vite.config.ts',
      './packages/shared/static-assets/vite.config.ts',
      './packages/shared-schema/vite.config.ts',
      './packages/mobile/vite.config.ts',
      './scripts/vite.config.ts',
      './deploy/app-subdomain/vite.config.ts',
    ],
  },
  staged: {
    '*.{ts,tsx,js,mjs,cjs}': (stagedFileNames) => {
      const lintableFileNames = stagedFileNames.filter(
        (fileName) =>
          !isGeneratedFile(fileName) && !isVendoredBundle(fileName) && !isHistoricalMigrationSource(fileName),
      );
      const historicalMigrationSources = stagedFileNames.filter(isHistoricalMigrationSource);
      return [
        ...(lintableFileNames.length > 0 ? [`vp check --fix ${lintableFileNames.map(shellQuote).join(' ')}`] : []),
        ...(historicalMigrationSources.length > 0
          ? [`vp check ${historicalMigrationSources.map(shellQuote).join(' ')}`]
          : []),
      ];
    },
    'packages/web/app/**/*.{ts,tsx}': () => ['vp run check:i18n', 'vp run check:i18n:orphans'],
    'packages/mobile/{src,app}/**/*.{ts,tsx}': () => 'vp run check:i18n:orphans',
    'packages/mobile/**/*.{ts,tsx,swift}': () => 'vp run check:mobile-board-art-network',
    'packages/shared/i18n/locales/**/*.json': () => 'vp run check:i18n:orphans',
    // Anything that can change what /api/internal/board-render draws has to move
    // the committed `&v=` constant with it, or Cloudflare keeps serving the old
    // pixels `immutable` for a year (#4773). Broad globs on purpose: the generator
    // derives its inputs from the board catalogue, so a narrow paths list here
    // would be a guard that silently stops guarding.
    //
    // `board-look` holds the Aura tuning the projection reads (glow reach, the
    // seam crossfade, the veil buckets), and the traced-art shards are hashed
    // into the version directly — both change pixels without touching anything
    // else listed here.
    '{packages/board-renderer/wasm/pkg/**,packages/shared/board-look/src/**,packages/shared/board-art-geometry/src/generated/**,packages/shared/board-render/{src/**,assets/**},packages/shared/frosted-bokeh/{src/**,assets/**},packages/backend/src/services/spray-og-card.ts,packages/shared/board-config/src/**,packages/board-constants/src/**,packages/web/public/images/**}':
      () => 'vp run check:board-render-version',
  },
  run: {
    tasks: {
      'auth:rehearsal': {
        command: 'tsx scripts/auth-rehearsal/index.ts',
        cache: false,
      },
      'auth:rehearsal:synthetic': {
        command: 'tsx scripts/auth-rehearsal/index.ts synthetic',
        cache: false,
      },
      'auth:revoke-sessions': {
        command: 'tsx packages/backend/src/scripts/auth-revoke-sessions.ts',
        cache: false,
      },
      'auth:import-identities': {
        command: 'tsx packages/backend/src/scripts/auth-import-identities.ts',
        cache: false,
      },
      'auth:reconcile-identities': {
        command: 'tsx packages/backend/src/scripts/auth-reconcile-identities.ts',
        cache: false,
      },
      // BA-04 web writer fence (docs/auth/better-auth-writer-fence-proof.md). `plan` is the
      // default and read-only; `verify` is read-only; `apply` needs the plan's SHA-256.
      'auth:fence': {
        command: 'tsx packages/backend/src/scripts/auth-fence.ts',
        cache: false,
      },
      'test:auth-identities': {
        command: 'vp test run --config packages/backend/vite.auth-identities.config.ts --maxWorkers=2 --reporter=agent',
        cache: false,
      },
      'qa:boards': {
        command: 'tsx scripts/board-qa.ts',
        cache: false,
      },
      'qa:boards:auth-drop': {
        command: 'tsx scripts/board-qa-auth-drop.ts',
        cache: false,
      },
      'qa:boards:ios-driver': {
        command: 'tsx scripts/board-qa-ios-driver.ts',
        cache: false,
      },
      'qa:boards:simulator-peer': {
        command: 'tsx scripts/board-qa-simulator-peer.ts',
        cache: false,
      },
      'qa:boards:test-usb': {
        command: 'uv run --script scripts/board-qa/usb-serial.test.py',
        cache: false,
      },
      // --- Database ---
      'db:up': {
        command: 'bash scripts/dev-db-up.sh',
        cache: false,
      },
      'db:migrate': {
        command: 'pnpm --filter @boardsesh/db run db:migrate',
        dependsOn: ['db:up'],
        cache: false,
      },
      // Read-only pre-flight for the VERIFY_MIGRATION_JOURNAL=1 gate that
      // production-deploy.yml runs (#2933): reports any journal migration with
      // no row in drizzle.__drizzle_migrations. One SELECT, no writes, no
      // migrate() call — safe to point at production before a deploy. No db:up
      // dependency: it's normally run by hand against DB_URL, same pattern as
      // db:dedupe-gyms.
      'db:verify-journal': {
        command: 'pnpm --filter @boardsesh/db run db:verify-journal',
        cache: false,
      },
      // Asserts that application sessions start with max_parallel_workers_per_gather=0
      // (#5352), and applies the database default when ADMIN_DATABASE_URL owns the
      // database. Exits 1 when neither holds — migration 0225 cannot fix it, because
      // ALTER DATABASE needs ownership the migration role deliberately does not have.
      // Add `-- --check-only` to report without ever issuing DDL.
      'db:verify-serial-plan': {
        command: 'pnpm --filter @boardsesh/db run db:verify-serial-plan',
        cache: false,
      },
      'db:studio': {
        command: 'pnpm --filter @boardsesh/db run db:studio',
        dependsOn: ['db:up'],
        cache: false,
      },
      // Rebase onto origin/main and move this branch's migration to the next free
      // number, keeping the author's SQL. Run it when main takes your number; CI
      // runs the same task from .github/workflows/db-migration-renumber.yml.
      'db:renumber': {
        command: 'tsx scripts/db-renumber-migration.ts',
        cache: false,
      },
      'db:seed-social': {
        command: 'pnpm --filter @boardsesh/db run db:seed-social',
        dependsOn: ['db:up'],
        cache: false,
      },
      'db:create-test-user': {
        command: 'pnpm --filter @boardsesh/db run db:create-test-user',
        dependsOn: ['db:up'],
        cache: false,
      },
      'db:seed-locations': {
        command: 'true',
        dependsOn: ['locations:aurora', 'locations:kilter', 'locations:moonboard'],
        cache: false,
      },
      'db:dedupe-gyms': {
        command: 'pnpm --filter @boardsesh/db run db:dedupe-gyms',
        // Intentionally no db:up dependency: this maintenance/reporting command
        // often targets DB_URL against a remote database instead of local Docker.
        cache: false,
      },
      'db:dedupe-beta-links': {
        command: 'pnpm --filter @boardsesh/db run db:dedupe-beta-links',
        // No db:up dependency, same rationale as db:dedupe-gyms: a maintainer
        // runs this by hand against DB_URL (often a remote database), not local
        // Docker. Dry-run by default; --apply is the only write path. Forward
        // flags with `vp run db:dedupe-beta-links -- --apply`.
        cache: false,
      },
      'db:audit-legacy-timestamps': {
        command: 'pnpm --filter @boardsesh/db run db:audit-legacy-timestamps',
        // No db:up: a maintainer points this read-only audit at DB_URL by hand
        // (usually a remote database), and it verifies its own transaction
        // safety. It must target the primary, not a hot standby: its
        // SERIALIZABLE READ ONLY DEFERRABLE snapshot is rejected there
        // ("cannot use serializable mode in a hot standby"). Replicas are only
        // for the plain-EXPLAIN plan review in docs/data/legacy-timestamp-audit.md.
        cache: false,
      },
      'db:refresh-climb-grades': {
        command: 'pnpm --filter @boardsesh/db run db:refresh-climb-grades',
        // No db:up dependency: this often targets a remote DB_URL and supports
        // read-only validation/dry-runs before writing published grade rows.
        cache: false,
      },
      'db:refresh-climb-neighbors': {
        command: 'pnpm --filter @boardsesh/db run db:refresh-climb-neighbors',
        // Same reasoning as db:refresh-climb-grades: often a remote DB_URL, and
        // --dry-run writes nothing. Forward flags with
        // `vp run db:refresh-climb-neighbors -- --board=kilter --full`.
        cache: false,
      },
      'db:refresh-moonboard-angle-estimates': {
        command: 'pnpm --filter @boardsesh/db run db:refresh-moonboard-angle-estimates',
        // Same reasoning as db:refresh-climb-grades: often a remote DB_URL, and
        // --validate-only / --dry-run write nothing.
        cache: false,
      },
      'db:dedupe-serial-boards': {
        command: 'pnpm --filter @boardsesh/db run db:dedupe-serial-boards',
        // No db:up dependency, same rationale as db:dedupe-gyms: a maintainer
        // runs this by hand against DB_URL (often a remote database), not local
        // Docker. Dry-run by default; --apply is the only write path. Forward
        // flags with `vp run db:dedupe-serial-boards -- --only-serial <s> --apply`.
        cache: false,
      },
      'test:db': {
        command: 'pnpm --filter @boardsesh/db run test',
      },
      'test:db:user-reference-catalog': {
        command: 'node --import tsx scripts/verify-user-reference-catalog.ts --run',
        // Creates its own offline cluster; never starts or adopts the shared development DB.
        // Explicit source/head/image/output arguments are required. A missing argument fails.
        cache: false,
      },
      // The migration-journal node:test suite CI runs (from ci.yml's db-migrations
      // job, against its current PostgreSQL service). It builds its own throwaway
      // migrations folder and database, so it needs no board data and no db:up.
      // Locally it skips unless DATABASE_URL/MIGRATION_JOURNAL_DB_URL points at
      // a local Postgres.
      'test:db:migration-journal': {
        command: 'pnpm --filter @boardsesh/db run test:migration-journal',
        cache: false,
      },
      'test:postgres18-contract': {
        command: 'bash scripts/postgres18-contract.sh',
        cache: false,
      },
      'test:postgres16-collation-repair': {
        command: 'bash scripts/postgres16-collation-repair-smoke.sh',
        cache: false,
      },
      'test:postgres16-role-transition': {
        command: 'bash scripts/postgres16-role-transition-smoke.sh',
        cache: false,
      },
      'test:postgres18-image': {
        command: 'bash scripts/postgres18-image-smoke.sh',
        cache: false,
      },
      'test:postgres18-architecture-image': {
        command: 'bash scripts/postgres18-architecture-smoke.sh',
        cache: false,
      },
      // Boots the exact image production runs (postgis/postgis:16-master,
      // PostGIS 3.7.0dev) beside the pinned PG18/3.6.4 artifact and copies the
      // application's whole spatial surface between them. Needs docker and
      // several minutes; it is the evidence behind the PostGIS blocker, not a
      // per-PR gate.
      'test:postgres18-spatial-rehearsal': {
        command: 'bash scripts/postgres18-spatial-rehearsal.sh',
        cache: false,
      },
      'test:postgres18-dev-db-image': {
        command: 'bash scripts/dev-db-image-smoke.sh',
        cache: false,
      },
      // Run the database-free audit suites in the db-migrations CI job.
      'test:db:legacy-timestamp-audit': {
        command: 'pnpm --filter @boardsesh/db run test:legacy-timestamp-audit',
      },
      'locations:aurora': {
        command: 'pnpm --filter @boardsesh/aurora-sync run sync:locations',
        dependsOn: ['db:up'],
        cache: false,
      },
      'locations:kilter': {
        command: 'pnpm --filter @boardsesh/kilter-sync run sync:locations',
        dependsOn: ['db:up'],
        cache: false,
      },
      'locations:moonboard': {
        command: 'pnpm --filter @boardsesh/moonboard-sync run sync:locations',
        dependsOn: ['db:up'],
        cache: false,
      },
      // Runs the cron scheduler against a local web server. Needs CRON_SECRET
      // and (usually) BOARDSESH_WEB_URL=http://localhost:3000 in the env.
      'scheduler:dev': {
        command: 'pnpm --filter @boardsesh/scheduler run dev',
        cache: false,
      },
      'seed:beta-links': {
        command: 'pnpm --filter @boardsesh/db run db:seed-beta-links',
        dependsOn: ['db:up'],
        cache: false,
      },
      'db:import-moonboard': {
        command: 'pnpm --filter @boardsesh/db run db:import-moonboard',
        dependsOn: ['db:up'],
        cache: false,
      },
      // Imports the full Woods Board catalog (5,400+ climbs) from a local
      // checkout of boardsesh/woodsboard-scraper. Point it at the catalog dir
      // with `vp run db:import-woods-catalog -- /path/to/catalog` (or set
      // WOODS_CATALOG_DIR). No db:up dependency: the prod import targets a
      // remote DB_URL, and the in-script guard (woods-import-guard.ts) is what
      // gates a non-local host — it refuses unless WOODS_IMPORT_ALLOW_REMOTE=1.
      // Booting local Docker first would only get in the way of that run.
      'db:import-woods-catalog': {
        command: 'pnpm --filter @boardsesh/db run db:import-woods-catalog',
        cache: false,
      },
      'db:import-places': {
        command: 'pnpm --filter @boardsesh/db run db:import-places',
        cache: false,
      },
      // Regenerates the committed MoonBoard cell->set map from the per-set board
      // art. No DB needed (reads images, writes a TS file). Pass `-- --check` for
      // a drift check that fails instead of writing.
      'db:generate-moonboard-cell-sets': {
        command:
          'pnpm --filter @boardsesh/db run db:generate-moonboard-cell-sets && vp fmt packages/shared/board-config/src/generated/moonboard-cell-sets.ts',
        cache: false,
      },
      // Writes the `hold_outline_overrides` rows out to the committed JSON files
      // `generate:board-art-geometry` merges into the shards. Reads a database,
      // so it is run by hand by whoever corrected the outline — then
      // `vp run generate:board-art-geometry`, then commit both. The shard drift
      // gate (`vp run check:board-art-geometry`) is what enforces the pair; this
      // task has no check mode of its own.
      'db:export-outline-overrides': {
        command:
          'bun run --filter=@boardsesh/db db:export-outline-overrides && vp fmt packages/shared/board-art-geometry/overrides',
        cache: false,
      },
      // Recomputes required_set_ids for every MoonBoard climb from its frames +
      // the cell->set map. No db:up dependency: run by hand against DB_URL (prod)
      // or after db:up locally, same pattern as db:dedupe-gyms.
      'db:backfill-moonboard-set-ids': {
        command: 'pnpm --filter @boardsesh/db run db:backfill-moonboard-set-ids',
        cache: false,
      },
      // Seeds the relational MoonBoard product/layout/set/hole/placement catalog.
      // Dry-run by default; pass `-- --apply` for the locked, validated write path.
      'db:backfill-moonboard-hardware': {
        command: 'pnpm --filter @boardsesh/db run db:backfill-moonboard-hardware',
        cache: false,
      },
      // Repairs existing Woods matching/feet metadata. Read-only unless --apply is passed.
      'db:repair-woods-rules': {
        command: 'pnpm --filter @boardsesh/db run db:repair-woods-rules',
        cache: false,
      },
      // Repairs only existing catalog-backed MoonBoard 8C/8C+ rows whose grade
      // columns are still NULL. Requires the full app catalog as input, reports
      // only by default, and writes only with an explicit `--apply`.
      'db:repair-moonboard-8c-grades': {
        command: 'pnpm --filter @boardsesh/db run db:repair-moonboard-8c-grades',
        cache: false,
      },
      // Repairs ticks whose attempt count was floored to 2 by the mobile
      // quick-tick clamp (#3937). Needs `-- --events <posthog-export>`; add
      // `--dry-run` to report without writing, `--revert <snapshot>` to undo.
      // Run by hand against DB_URL with UPDATE rights, same pattern as
      // db:dedupe-gyms.
      'db:backfill-clamped-send-attempts': {
        command: 'pnpm --filter @boardsesh/db run db:backfill-clamped-send-attempts',
        cache: false,
      },

      // --- Codegen (GraphQL types for client + backend resolvers) ---
      // Direct workspace-binary invocation; no remote package runner.
      // print-schema concatenates the modular gql typeDefs into a single SDL
      // file that graphql-codegen reads as its schema input.
      codegen: {
        command:
          'tsx packages/shared-schema/scripts/print-schema.ts && graphql-codegen && vp fmt packages/shared-schema/src/generated/ packages/shared/graphql/src/generated/',
        cache: {
          input: [
            'codegen.ts',
            'packages/shared-schema/scripts/print-schema.ts',
            'packages/shared-schema/src/schema/**/*.ts',
            'packages/shared-schema/src/types/**/*.ts',
            'packages/shared/graphql/src/**/*.ts',
            '!packages/shared/graphql/src/generated/**',
            'packages/web/app/**/*.{ts,tsx}',
            '!packages/web/app/lib/graphql/**',
            '!packages/web/**/*.test.{ts,tsx}',
          ],
        },
      },

      // --- Build (topological order via dependsOn) ---
      'build:shared': {
        command: 'pnpm --filter @boardsesh/shared-schema run build',
        dependsOn: ['codegen'],
      },
      'build:crypto': {
        command: 'pnpm --filter @boardsesh/crypto run build',
      },
      'build:constants': {
        command: 'pnpm --filter @boardsesh/board-constants run build',
        dependsOn: ['build:shared'],
      },
      'generate:board-constants': {
        command: 'pnpm --filter @boardsesh/board-constants run generate',
        cache: false,
      },
      'build:db': {
        command: 'pnpm --filter @boardsesh/db run build',
        dependsOn: ['build:shared'],
      },
      'build:sync-runtime': {
        command: 'pnpm --filter @boardsesh/sync-runtime run build',
      },
      'build:scheduler': {
        command: 'pnpm --filter @boardsesh/scheduler run build',
      },
      'build:location-sync': {
        command: 'pnpm --filter @boardsesh/location-sync run build',
        dependsOn: ['build:shared', 'build:constants', 'build:db'],
      },
      'build:moonboard-sync': {
        command: 'pnpm --filter @boardsesh/moonboard-sync run build',
        dependsOn: ['build:db', 'build:location-sync'],
      },
      'build:quantum-sync': {
        command: 'pnpm --filter @boardsesh/quantum-sync run build',
        dependsOn: ['build:sync-runtime'],
      },
      'build:aurora': {
        command: 'pnpm --filter @boardsesh/aurora-sync run build',
        dependsOn: ['build:shared', 'build:crypto', 'build:db', 'build:location-sync', 'build:sync-runtime'],
      },
      'build:kilter': {
        command: 'pnpm --filter @boardsesh/kilter-sync run build',
        dependsOn: ['build:shared', 'build:crypto', 'build:db', 'build:location-sync', 'build:sync-runtime'],
      },
      'build:backend': {
        command: 'pnpm --filter boardsesh-backend run build',
        dependsOn: [
          'build:shared',
          'build:crypto',
          'build:db',
          'build:constants',
          'build:aurora',
          'build:kilter',
          'build:quantum-sync',
        ],
      },
      'build:docs': {
        command: 'pnpm --filter @boardsesh/docs run build',
        cache: false,
      },
      'typecheck:docs': {
        command: 'pnpm --filter @boardsesh/docs run typecheck',
        cache: false,
      },
      'typecheck:store-links': {
        command: 'pnpm --filter @boardsesh/store-links run typecheck',
      },
      'typecheck:developer-docs': {
        command: 'pnpm --filter @boardsesh/developer-docs run typecheck',
      },
      'typecheck:web-api-docs': {
        command: 'pnpm --filter @boardsesh/web-api-docs run typecheck',
      },
      'typecheck:docs-links': {
        command: 'pnpm --filter @boardsesh/docs-links run typecheck',
      },
      'build:web': {
        command: 'pnpm --filter @boardsesh/web run build',
        dependsOn: ['build:shared', 'build:crypto', 'build:db', 'build:constants'],
        // Forwarded into the task (vp runs tasks with a filtered environment)
        // and part of the cache key. Since W-24 (#4438) BOARDSESH_WEB no longer
        // bakes any /app rewrite into a production build — next.config.mjs gates
        // the static fallback on NODE_ENV=development — but the flag is still
        // read at request time (the Expo auth bridge in app/layout.tsx, the
        // middleware /app carve-out), so keep it in the key. Retained Next
        // assets are a separate build-time production opt-in.
        cache: { env: ['BOARDSESH_WEB', 'NEXT_PUBLIC_RETAINED_NEXT_ASSETS'] },
      },
      'build:expo-web': {
        // Static Expo web export into packages/web/public/app (gitignored) —
        // a LOCAL/dev artifact since W-24 (#4438) retired the /app static path.
        // It backs `dev:mobile:web-static` and the CI bundle check; production
        // publishes the `--subdomain` (baseUrl /) export to app.boardsesh.com.
        // Pass `-- <output-dir>` for a different target (the script strips vp's
        // forwarded `--`).
        command: 'bash scripts/build-expo-web-export.sh',
        dependsOn: ['mobile:web-runtime:install'],
        cache: false,
      },
      'verify:graphql-treeshake': {
        command: 'tsx packages/web/scripts/verify-graphql-treeshake.ts',
        dependsOn: ['build:web'],
        cache: false,
      },
      // Guards the migration folder against the failures that are invisible in
      // review and silent at deploy time: a .sql with no journal entry (never
      // runs), a journal entry with no .sql (crashes the migrator), a duplicate
      // number, and a `when` that isn't newer than main's (skipped forever).
      'check:db-migrations': {
        command: 'tsx scripts/check-db-migrations.ts',
        cache: false,
      },
      'check:i18n': {
        command: 'tsx packages/web/scripts/check-untranslated-strings.ts',
        cache: false,
      },
      // Writer copy for /apps and /compare/spray-wall-apps -> appGuides.json + the page registry.
      // `vp run app-guides:import -- <copy-dir> [--allow-pending] [--check]`; see the script header.
      'app-guides:import': {
        command: 'tsx scripts/app-guides/import-copy.ts',
        cache: false,
      },
      // The all-storefront App Store rating the app guides show; prints the JSON for
      // BOARDSESH_APP_STORE_RATING. One public lookup per storefront, 300 ms apart.
      'app-guides:rating': {
        command: 'tsx scripts/app-guides/app-store-rating.ts',
        cache: false,
      },
      // Render design previews, publish them to dev storage, and update links.
      'design:mockups': {
        command: 'tsx packages/web/scripts/capture-design-mockups.ts',
        cache: false,
      },
      'design:publish': {
        command: 'tsx scripts/publish-design-previews.ts',
        cache: false,
      },
      // Help-page screenshots. The raw PNGs are gitignored device captures, so
      // `help:publish-shots` puts them in the dev bucket for review and keeps
      // docs/help-screenshots.{json,md} pointing at them; `help:convert-shots`
      // turns the same directory into the committed webp assets the page ships.
      'help:publish-shots': {
        command: 'tsx scripts/publish-help-shots.ts',
        cache: false,
      },
      'help:convert-shots': {
        command: 'tsx scripts/convert-help-shots.ts',
        cache: false,
      },
      // Website screenshots for the gym help pages: drives the Manage gym screens
      // on the local dev stack (`vp run dev`) and writes
      // packages/docs/media/images/help/gym/*.webp. Runbook: docs/operations/docs-site.md.
      'help:gym-shots': {
        command:
          'TEST_USER_EMAIL=test@boardsesh.com TEST_USER_PASSWORD=test PLAYWRIGHT_SKIP_CLASSIC_SETUP=1 PLAYWRIGHT_TEST_BASE_URL=${PLAYWRIGHT_TEST_BASE_URL:-http://localhost:3000} pnpm --filter @boardsesh/web exec playwright test --project=help-screenshots --trace off',
        cache: false,
      },
      // Silent screen recordings, for the gestures a still cannot teach. The raw
      // .mov files are gitignored device captures under .boardsesh/help-clips/raw;
      // this writes the committed mp4/webm pair plus a webp poster frame.
      // Recording contract and size budget: docs/marketing/help-clips.md.
      'help:convert-clips': {
        command: 'tsx scripts/help-convert-clips.ts',
        cache: false,
      },
      // Homepage showcase video. `video:record` drives the simulators and
      // writes the footage + anchors under .boardsesh/showcase-video/work
      // (runbook: docs/marketing/showcase-video.md); `video:render` renders
      // marketing/showcase-video/ frame by frame in Chromium and encodes
      // its targets: homepage + social by default, `--target all` for the store
      // and ad cuts (see its --help). `video` runs both.
      'video:record': {
        command: 'tsx scripts/showcase-video-record.ts',
        cache: false,
      },
      'video:tutorial': {
        command: 'tsx scripts/instructional-video.ts',
        cache: false,
      },
      'video:tutorial:publish': {
        command: 'tsx scripts/instructional-video-publish.ts',
        cache: false,
      },
      'video:render': {
        command: 'tsx packages/web/scripts/render-showcase-video.ts',
        cache: false,
      },
      video: {
        command: 'vp run video:record && vp run video:render',
        cache: false,
      },
      // The /help/spray-walls walkthrough uses current iPhone takes.
      'video:spray-walkthrough': {
        command: 'tsx packages/web/scripts/render-spray-walkthrough.ts',
        cache: false,
      },
      'video:spray-walkthrough:landscape': {
        command: 'tsx packages/web/scripts/render-spray-walkthrough-landscape.ts',
        cache: false,
      },
      'video:spray-editor': {
        command: 'tsx packages/web/scripts/render-spray-editor.ts',
        cache: false,
      },
      // Two-way i18n guard: catalog keys with no reference, code references with
      // no catalog key (#4416), and mobile files reading an unbundled namespace.
      'check:i18n:orphans': {
        command: 'tsx packages/web/scripts/check-orphaned-i18n-keys.ts',
        cache: false,
      },
      'check:mobile-board-art-network': {
        command: 'tsx scripts/mobile-board-art-network-check.ts',
        cache: false,
      },
      'generate:static-assets': {
        command: 'tsx scripts/generate-static-assets.ts',
        cache: false,
      },
      'check:static-assets': {
        command: 'tsx scripts/generate-static-assets.ts --check',
        cache: false,
      },
      'upload:static-assets': {
        command: 'tsx scripts/upload-static-assets.ts',
        cache: false,
      },
      'upload:next-static-assets': {
        command: 'tsx scripts/upload-next-static-assets.ts',
        cache: false,
      },
      'storage:migrate-static-assets': {
        command: 'tsx scripts/migrate-static-assets.ts',
        cache: false,
      },
      // One-shot migration of the Railway object-storage bucket into the two
      // Cloudflare R2 buckets. Needs both credential sets; see
      // docs/operations/user-media-storage.md for the runbook.
      'storage:migrate-user-media': {
        command: 'tsx scripts/migrate-user-media.ts',
        cache: false,
      },
      // One-shot, no-delete copy of the live XPRem bucket from Tigris to R2.
      // Source credentials are read from Railway; see docs/operations/mobile-ota-updates.md.
      'storage:migrate-ota': {
        command: 'tsx scripts/migrate-ota-storage.ts',
        cache: false,
      },
      'storage:verify-snapshots': {
        command: 'tsx scripts/verify-board-snapshots.ts',
        cache: false,
      },
      'generate:acknowledgements': {
        command: 'node --import tsx scripts/fetch-acknowledgements.ts',
        cache: false,
      },
      'generate:dark-board-art': {
        command: 'node --import tsx scripts/generate-dark-board-art.ts',
        cache: false,
      },
      // The partner image credit band's icon + wordmark, one PNG per tier and
      // theme (partner-watermark.ts). Committed so no request runs Pango; rerun
      // `generate:board-render-version` after it to move PARTNER_RENDER_VERSION.
      'generate:partner-badges': {
        command: 'node --import tsx scripts/generate-partner-badges.ts',
        cache: false,
      },
      // Traced hold silhouettes, per-hold art lightness and painted-LED offsets
      // for every board in the catalogue (#2202). Committed because nothing at
      // runtime can decode the board art; `check:` is the drift gate. ~110s for
      // the whole catalogue, so it is a CI job rather than a pre-commit hook.
      'generate:board-art-geometry': {
        command: 'node --import tsx scripts/generate-board-art-geometry.ts',
        cache: false,
      },
      'check:board-art-geometry': {
        command: 'node --import tsx scripts/generate-board-art-geometry.ts --check',
        cache: false,
      },
      'generate:woods-dark-art': {
        command: 'node --import tsx scripts/generate-woods-dark-art.ts',
        cache: false,
      },
      'generate:woods-hold-positions': {
        command: 'node --import tsx scripts/generate-woods-hold-positions.ts',
        cache: false,
      },
      'check:woods-hold-positions': {
        command: 'node --import tsx scripts/generate-woods-hold-positions.ts --check',
        cache: false,
      },
      'generate:oss-licenses': {
        command: 'node --import tsx scripts/generate-oss-licenses.ts',
        cache: false,
      },
      'generate:changelog': {
        command: 'node --import tsx scripts/generate-changelog.ts',
        cache: false,
      },
      // The `&v=` cache version in every /api/internal/board-render URL. Committed
      // (not computed at build time) because the value has to be byte-identical in
      // web's client bundle, the RSC graph and the Node route handler — see the
      // header comment in the generator. `check:` is the drift gate.
      'generate:board-render-version': {
        command: 'node --import tsx scripts/generate-board-render-version.ts',
        cache: false,
      },
      'check:board-render-version': {
        command: 'node --import tsx scripts/generate-board-render-version.ts --check',
        cache: false,
      },
      // The token tables in docs/design/ai-design-guidelines.md, generated from the real
      // token sources between `velvet-tokens` markers. `check:` is the drift gate.
      'docs:velvet-tokens': {
        command: 'node --import tsx scripts/generate-velvet-token-tables.ts',
        cache: false,
      },
      'check:velvet-tokens': {
        command: 'node --import tsx scripts/generate-velvet-token-tables.ts --check',
        cache: false,
      },
      'check:docs': {
        command: 'node --import tsx scripts/check-docs.ts',
        cache: false,
      },
      // The public /v1 contract as a committed document, so a contract change is
      // a reviewable JSON diff. `check:` is the drift gate.
      'generate:public-api-openapi': {
        command: 'node --import tsx scripts/generate-public-api-openapi.ts',
        cache: false,
      },
      'check:public-api-openapi': {
        command: 'node --import tsx scripts/generate-public-api-openapi.ts --check',
        cache: false,
      },
      // A change to that document needs a changelog entry: the newest entry names
      // its hash, and on a PR (PR_BASE_SHA) published entries may not change.
      'check:public-api-changelog': {
        command: 'node --import tsx scripts/check-public-api-changelog.ts',
        cache: false,
      },
      'check:changelog': {
        command: 'node --import tsx scripts/generate-changelog.ts --check',
        cache: false,
      },
      'changelog:discord-summary': {
        command: 'node --import tsx scripts/changelog-discord-summary.ts',
        cache: false,
      },
      'cleanup:branches': {
        command: 'node --import tsx scripts/cleanup-merged-branches.ts',
        cache: false,
      },
      'check:commit-message': {
        command: 'tsx scripts/check-commit-message.ts',
        cache: false,
      },
      'check:release-notes': {
        command: 'tsx scripts/check-release-notes.ts',
        cache: false,
      },
      'check:pr-test-plan': {
        command: 'tsx scripts/check-pr-test-plan.ts',
        cache: false,
      },
      'test:large-files': {
        command: 'node --test scripts/check-large-files.test.mjs',
        cache: false,
      },
      'check:large-files': {
        command: 'node scripts/check-large-files.mjs',
        dependsOn: ['test:large-files'],
        cache: false,
      },
      'docker-context:backend': {
        command: 'node scripts/create-service-docker-context.mjs backend',
        cache: false,
      },
      'docker-context:web': {
        command: 'node scripts/create-service-docker-context.mjs web',
        cache: false,
      },
      'docker-context:sync': {
        command: 'node scripts/create-service-docker-context.mjs sync',
        cache: false,
      },
      'docker-context:ci': {
        command: 'node scripts/create-service-docker-context.mjs ci',
        cache: false,
      },
      'test:service-deploy-inputs': {
        command:
          'node --test scripts/check-service-deploy-inputs.test.mjs scripts/production-backend-smoke.test.mjs scripts/production-deploy-changes.test.mjs scripts/production-deploy-watchdog.test.mjs scripts/production-web-deploy-targets.test.mjs scripts/railway-deployment-rollback.test.mjs scripts/railway-deployment-status.test.mjs scripts/mobile-ota-schema-ready.test.mjs scripts/mobile-ota-server-ready.test.mjs scripts/ota-server-deploy.test.mjs scripts/mobile-ota-unlock-wait.test.mjs',
        cache: false,
      },
      'check:service-deploy-inputs': {
        command: 'node scripts/check-service-deploy-inputs.mjs',
        dependsOn: ['test:service-deploy-inputs'],
        cache: false,
      },
      build: {
        command: 'true',
        dependsOn: ['build:backend', 'build:web', 'build:moonboard-sync', 'build:quantum-sync'],
      },

      // --- Typecheck (depends on build for type declarations) ---
      // Repo-root scripts/ had no typecheck at all, so type errors there only
      // surfaced when a scheduled workflow failed at runtime. Scoped to the
      // Discord feedback pipeline via scripts/tsconfig.json; widen its
      // `include` as other scripts are made type-clean.
      // typescript is a ROOT devDependency for this. Making scripts/ a workspace
      // package to scope it instead does not work: the service Docker contexts
      // copy workspace manifests from packages/ only, so a workspace outside it
      // fails check:service-deploy-inputs and would need all three Dockerfiles
      // changed to ship build tooling into production images.
      'typecheck:scripts': {
        command: 'tsc -p scripts/tsconfig.json',
        dependsOn: ['codegen'],
      },
      'typecheck:shared': {
        command: 'pnpm --filter @boardsesh/shared-schema run typecheck',
        dependsOn: ['build:shared'],
      },
      'typecheck:db': {
        command: 'pnpm --filter @boardsesh/db run typecheck',
        dependsOn: ['build:db'],
      },
      'typecheck:backend': {
        command: 'pnpm --filter boardsesh-backend run typecheck',
        dependsOn: ['build:backend'],
      },
      'typecheck:web': {
        command: 'pnpm --filter @boardsesh/web run typecheck',
        dependsOn: ['build:web'],
      },
      'typecheck:auth-proofs': {
        command: 'tsc -p packages/web/auth-proofs/tsconfig.json --noEmit',
        // The proofs import both packages; always verify their explicit TS project.
        cache: false,
      },
      'typecheck:ble-core': {
        command: 'pnpm --filter @boardsesh/ble-core run typecheck',
      },
      'typecheck:aurora-ble-protocol': {
        command: 'pnpm --filter @boardsesh/aurora-ble-protocol run typecheck',
      },
      'typecheck:kilter-ble-protocol': {
        command: 'pnpm --filter @boardsesh/kilter-ble-protocol run typecheck',
      },
      'typecheck:moonboard-ble-protocol': {
        command: 'pnpm --filter @boardsesh/moonboard-ble-protocol run typecheck',
      },
      'typecheck:quantum-ble-protocol': {
        command: 'pnpm --filter @boardsesh/quantum-ble-protocol run typecheck',
      },
      'typecheck:woods-ble-protocol': {
        command: 'pnpm --filter @boardsesh/woods-ble-protocol run typecheck',
      },
      'typecheck:ble-protocol': {
        command: 'pnpm --filter @boardsesh/ble-protocol run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:queue': {
        command: 'pnpm --filter @boardsesh/queue run typecheck',
      },
      'typecheck:privacy': {
        command: 'pnpm --filter @boardsesh/privacy run typecheck',
      },
      'typecheck:queue-runtime': {
        command: 'pnpm --filter @boardsesh/queue-runtime run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:offline-sync': {
        command: 'pnpm --filter @boardsesh/offline-sync run typecheck',
        // The mutation whitelist drift test reads generated schema types.
        dependsOn: ['codegen'],
      },
      'typecheck:queue-react': {
        command: 'pnpm --filter @boardsesh/queue-react run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:board-presence': {
        command: 'pnpm --filter @boardsesh/board-presence run typecheck',
        dependsOn: ['build:shared'],
      },
      'typecheck:board-presence-react': {
        command: 'pnpm --filter @boardsesh/board-presence-react run typecheck',
        dependsOn: ['build:shared'],
      },
      'typecheck:playlists-react': {
        command: 'pnpm --filter @boardsesh/playlists-react run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:board-react': {
        command: 'pnpm --filter @boardsesh/board-react run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:create-climb-react': {
        command: 'pnpm --filter @boardsesh/create-climb-react run typecheck',
        // This compiler follows shared-schema source while codegen rewrites it.
        dependsOn: ['codegen'],
      },
      'typecheck:party-profile': {
        command: 'pnpm --filter @boardsesh/party-profile run typecheck',
      },
      'typecheck:watch-pairing': {
        command: 'pnpm --filter @boardsesh/watch-pairing run typecheck',
      },
      'typecheck:auth-protocol': {
        command: 'pnpm --filter @boardsesh/auth-protocol run typecheck',
      },
      'typecheck:public-api': {
        command: 'pnpm --filter @boardsesh/public-api run typecheck',
      },
      'typecheck:mcp': {
        command: 'vp exec tsc --noEmit -p packages/mcp/tsconfig.json',
      },
      'package:mcp': {
        command: 'node packages/mcp/scripts/package.mjs',
        cache: false,
      },
      'typecheck:analytics': {
        command: 'pnpm --filter @boardsesh/analytics run typecheck',
      },
      'typecheck:pr-body': {
        command: 'pnpm --filter @boardsesh/pr-body run typecheck',
      },
      'typecheck:static-assets': {
        command: 'pnpm --filter @boardsesh/static-assets run typecheck',
      },
      'typecheck:climb-actions': {
        command: 'pnpm --filter @boardsesh/climb-actions run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:key-value-storage': {
        command: 'pnpm --filter @boardsesh/key-value-storage run typecheck',
      },
      'typecheck:wled-ble-protocol': {
        command: 'pnpm --filter @boardsesh/wled-ble-protocol run typecheck',
        cache: false,
      },
      'typecheck:led-controller': {
        command: 'pnpm --filter @boardsesh/led-controller run typecheck',
      },
      'typecheck:board-config': {
        command: 'pnpm --filter @boardsesh/board-config run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:frosted-bokeh': {
        command: 'pnpm --filter @boardsesh/frosted-bokeh run typecheck',
      },
      'typecheck:board-layers': {
        command: 'pnpm --filter @boardsesh/board-layers run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:board-render': {
        command: 'pnpm --filter @boardsesh/board-render run typecheck',
        dependsOn: ['build:constants'],
      },
      'typecheck:hold-detection': {
        command: 'pnpm --filter @boardsesh/hold-detection run typecheck',
      },
      'typecheck:spray-wall-geometry': {
        command: 'pnpm --filter @boardsesh/spray-wall-geometry run typecheck',
      },
      'typecheck:board-art-geometry': {
        command: 'pnpm --filter @boardsesh/board-art-geometry run typecheck',
        dependsOn: ['build:constants'],
      },
      'typecheck:play-view': {
        command: 'pnpm --filter @boardsesh/play-view run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:playback-react': {
        command: 'pnpm --filter @boardsesh/playback-react run typecheck',
        dependsOn: ['build:constants'],
      },
      'typecheck:profile-stats': {
        command: 'pnpm --filter @boardsesh/profile-stats run typecheck',
        dependsOn: ['build:constants'],
      },
      'typecheck:playlist-generator': {
        command: 'pnpm --filter @boardsesh/playlist-generator run typecheck',
      },
      'typecheck:workout-summary': {
        command: 'pnpm --filter @boardsesh/workout-summary run typecheck',
      },
      'typecheck:new-benchmarks': {
        command: 'pnpm --filter @boardsesh/new-benchmarks run typecheck',
      },
      'typecheck:playlist-covers': {
        command: 'pnpm --filter @boardsesh/playlist-covers run typecheck',
      },
      'typecheck:connected-apps': {
        command: 'pnpm --filter @boardsesh/connected-apps run typecheck',
      },
      'typecheck:climb-filters': {
        command: 'pnpm --filter @boardsesh/climb-filters run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:gym-filters': {
        command: 'pnpm --filter @boardsesh/gym-filters run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:community-roles': {
        command: 'pnpm --filter @boardsesh/community-roles run typecheck',
      },
      'typecheck:directory-moderation': {
        command: 'pnpm --filter @boardsesh/directory-moderation run typecheck',
      },
      'typecheck:consent': {
        command: 'pnpm --filter @boardsesh/consent run typecheck',
      },
      'typecheck:kiosk': {
        command: 'pnpm --filter @boardsesh/kiosk run typecheck',
      },
      'typecheck:i18n': {
        command: 'pnpm --filter @boardsesh/i18n run typecheck',
      },
      'typecheck:email': {
        command: 'pnpm --filter @boardsesh/email run typecheck',
      },
      'typecheck:graphql': {
        command: 'pnpm --filter @boardsesh/graphql run typecheck',
        dependsOn: ['codegen'],
      },
      'typecheck:graphql-client': {
        command: 'pnpm --filter @boardsesh/graphql-client run typecheck',
      },
      'typecheck:mobile': {
        command: 'pnpm --filter @boardsesh/mobile run typecheck',
        dependsOn: ['build:shared', 'build:constants', 'mobile:web-runtime:install'],
      },
      'typecheck:hold-detector': {
        command: 'pnpm --filter @boardsesh/hold-detector run typecheck',
        dependsOn: ['build:db', 'build:shared'],
      },
      'typecheck:kilter': {
        command: 'pnpm --filter @boardsesh/kilter-sync run typecheck',
        dependsOn: ['build:kilter'],
      },
      'typecheck:aurora': {
        command: 'pnpm --filter @boardsesh/aurora-sync run typecheck',
        dependsOn: ['build:aurora'],
      },
      'typecheck:location-sync': {
        command: 'pnpm --filter @boardsesh/location-sync run typecheck',
        dependsOn: ['build:location-sync'],
      },
      'typecheck:moonboard-sync': {
        command: 'pnpm --filter @boardsesh/moonboard-sync run typecheck',
        dependsOn: ['build:moonboard-sync'],
      },
      'typecheck:quantum-sync': {
        command: 'pnpm --filter @boardsesh/quantum-sync run typecheck',
        dependsOn: ['build:quantum-sync'],
      },
      'typecheck:sync-runtime': {
        command: 'pnpm --filter @boardsesh/sync-runtime run typecheck',
        dependsOn: ['build:sync-runtime'],
      },
      // The nine `build:*` entries in this list stand in for the `typecheck:*`
      // tasks of the same packages (shared-schema, db, backend, aurora-sync,
      // kilter-sync, location-sync, moonboard-sync, quantum-sync, sync-runtime). Each of them
      // runs plain `tsc` for `build` and `tsc --noEmit` for `typecheck` against
      // the SAME tsconfig.json — same `include: ["src/**/*"]`, which covers
      // their test files too — and every `typecheck:X` already dependsOn
      // `build:X`. Listing both compiled each package twice back to back: 51
      // CPU-seconds of literal duplicate work per CI run, with
      // `typecheck:backend` the task that ended the non-web half of the job.
      // No coverage is lost: emit-mode `tsc` reports a superset of `--noEmit`
      // diagnostics over the same files (it adds declaration-emit errors).
      //
      // THE INVARIANT THIS BUYS INTO, which is invisible from this file: it
      // holds only while those nine packages' `build` script stays plain `tsc`
      // over the same tsconfig their `typecheck` script uses. The day one of
      // them gains a `tsconfig.build.json` that excludes tests, or switches
      // `build` to a bundler (tsup/esbuild/`bun build`), this aggregate
      // silently stops type-checking it — nothing goes red, coverage just
      // evaporates. Put that package's `typecheck:X` back in this list in the
      // same commit. The `typecheck:X` task definitions above are deliberately
      // kept so `vp run typecheck:backend` still works on its own locally.
      //
      // All nine `build:*` are named here even though build:aurora,
      // build:kilter, build:location-sync and build:sync-runtime arrive
      // transitively via build:backend today, and build:shared/build:db via
      // build:web: spelling them out means an unrelated edit to someone else's
      // dependsOn cannot quietly drop one of them out of the typecheck graph.
      // `scheduler` follows the same plain-`tsc` build/typecheck pattern, so the
      // aggregate `typecheck` task below depends on `build:scheduler` rather
      // than this standalone task (kept for `vp run typecheck:scheduler`).
      'typecheck:scheduler': {
        command: 'pnpm --filter @boardsesh/scheduler run typecheck',
        dependsOn: ['build:scheduler'],
      },
      typecheck: {
        command: 'true',
        dependsOn: [
          'typecheck:mcp',
          'typecheck:scripts',
          'typecheck:pr-body',
          'build:shared',
          'build:db',
          'build:backend',
          'typecheck:web',
          'typecheck:docs',
          'typecheck:docs-links',
          'typecheck:web-api-docs',
          'typecheck:developer-docs',
          'typecheck:store-links',
          'typecheck:auth-proofs',
          'typecheck:ble-protocol',
          'typecheck:ble-core',
          'typecheck:aurora-ble-protocol',
          'typecheck:kilter-ble-protocol',
          'typecheck:moonboard-ble-protocol',
          'typecheck:quantum-ble-protocol',
          'typecheck:woods-ble-protocol',
          'typecheck:queue',
          'typecheck:privacy',
          'typecheck:queue-runtime',
          'typecheck:offline-sync',
          'typecheck:queue-react',
          'typecheck:board-presence',
          'typecheck:board-presence-react',
          'typecheck:playlists-react',
          'typecheck:board-react',
          'typecheck:create-climb-react',
          'typecheck:party-profile',
          'typecheck:watch-pairing',
          'typecheck:auth-protocol',
          'typecheck:public-api',
          'typecheck:analytics',
          'typecheck:climb-actions',
          'typecheck:key-value-storage',
          'typecheck:led-controller',
          'typecheck:wled-ble-protocol',
          'typecheck:board-config',
          'typecheck:board-layers',
          'typecheck:board-render',
          'typecheck:frosted-bokeh',
          'typecheck:board-art-geometry',
          'typecheck:hold-detection',
          'typecheck:hold-detector',
          'typecheck:spray-wall-geometry',
          'typecheck:play-view',
          'typecheck:playback-react',
          'typecheck:profile-stats',
          'typecheck:playlist-generator',
          'typecheck:workout-summary',
          'typecheck:new-benchmarks',
          'typecheck:playlist-covers',
          'typecheck:connected-apps',
          'typecheck:climb-filters',
          'typecheck:gym-filters',
          'typecheck:community-roles',
          'typecheck:directory-moderation',
          'typecheck:consent',
          'typecheck:kiosk',
          'typecheck:i18n',
          'typecheck:email',
          'typecheck:graphql',
          'typecheck:graphql-client',
          'typecheck:mobile',
          'build:kilter',
          'build:aurora',
          'build:location-sync',
          'build:moonboard-sync',
          'build:quantum-sync',
          'build:sync-runtime',
          'build:scheduler',
        ],
      },
      // Footgun-proof scoped test runs. `vp test --project <name> run` (the
      // `--project` flag BEFORE the `run` subcommand) silently treats the name
      // as a filename filter and runs ~1 file — a false green. These aliases
      // wrap the correct `vp test run --project <name>` form so the order can't
      // be got wrong. cache:false so tests always re-run.
      'test:mobile': {
        command: 'vp test run --project mobile',
        cache: false,
      },
      'test:web': {
        command: 'vp test run --project web',
        cache: false,
      },
      // Both backend projects: `backend-serial` holds the files that share
      // roles, pg-boss queues and the job ledger and must run one at a time
      // (packages/backend/vitest-serial-files.ts).
      // Two runs, one after the other: `backend-serial` files must never run
      // beside `backend` files or each other (see vitest-serial-files.ts), and
      // CI runs them the same way (unsharded, after the sharded backend step).
      'test:backend': {
        command: 'vp test run --project backend && vp test run --project backend-serial',
        cache: false,
      },
      'test:native-contract': {
        command: 'vp test run --config packages/backend/vite.native-contract.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:auth-mirror': {
        command:
          'BOARDSESH_MIRROR_PROOF_MODE=on vp test run --config packages/backend/vite.auth-mirror.config.ts --maxWorkers=2 --reporter=agent',
        cache: false,
      },
      // BA-04 identity mirror boot and import preconditions, end to end on a copy
      // of the fresh canonical proof database (docs/auth/better-auth-identity-import.md).
      'test:identity-import-proof': {
        command:
          'vp test run --config packages/backend/vite.identity-import-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:credential-writer': {
        command:
          'vp test run --config packages/backend/vite.credential-writer-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:provider-credential-writer': {
        command:
          'vp test run --config packages/backend/vite.provider-credential-writer-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:first-password-credential-writer': {
        command:
          'vp test run --config packages/backend/vite.first-password-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:native-handoff-credential-writer': {
        command:
          'vp test run --config packages/backend/vite.native-handoff-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:browser-renewal-credential-writer': {
        command:
          'vp test run --config packages/backend/vite.browser-renewal-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:auth-authority': {
        command: 'vp test run --config packages/backend/vite.auth-authority.config.ts --maxWorkers=2 --reporter=agent',
        cache: false,
      },
      // The full-schema case needs AUTH_FENCE_TEST_SCHEMA_FILE and a loopback
      // AUTH_FENCE_TEST_DATABASE_URL; without them only the unit cases run.
      'test:auth-fence': {
        command: 'vp test run --config packages/backend/vite.auth-fence.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:password-login-backend': {
        command:
          'vp test run --config packages/backend/vite.password-login-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:registration-credential-writer': {
        command:
          'vp test run --config packages/backend/vite.registration-proof.config.ts --maxWorkers=1 --reporter=agent',
        cache: false,
      },
      'test:auth-web-credential-proof': {
        command:
          'vp test run --config packages/web/auth-proofs/credential-proof.vite.config.ts --maxWorkers=1 --reporter=agent',
        dependsOn: ['typecheck:auth-proofs'],
        cache: false,
      },
      // The offline-sync engine suites live in their own Vitest project
      // (packages/shared/offline-sync/vite.config.ts, name: 'offline-sync').
      // Neither `test:mobile` nor the backend project pulls them in, so a
      // snapshot-bootstrap change validated with only those two runs is a false
      // green — hence its own alias next to the others.
      'test:offline-sync': {
        command: 'vp test run --project offline-sync',
        cache: false,
      },

      // --- Mobile validation ---
      'mobile:web-runtime:install': {
        command: 'pnpm --dir packages/mobile/web-runtime install --frozen-lockfile',
        cache: false,
      },
      'check:mobile-native-deps': {
        command: 'tsx scripts/mobile-native-deps-check.ts',
        cache: false,
      },
      'check:mobile-expo-deps-pinned': {
        command: 'tsx scripts/mobile-expo-deps-pinned-check.ts',
        cache: false,
      },
      'check:mobile-deps': {
        command: 'tsx scripts/mobile-deps-check.ts',
        cache: false,
      },
      'check:mobile-ota-compat': {
        command: 'tsx scripts/mobile-ota-compat-check.ts',
        cache: false,
      },
      'check:mobile-embedded-commit-time': {
        // Postcondition for a native build: assert the app.manifest it just wrote
        // is stamped with HEAD's committer date, not build time. Only meaningful
        // after a release bundle exists, so it runs inside the native workflows
        // rather than in ci.yml.
        command: 'tsx scripts/mobile-embedded-commit-time-check.ts',
        cache: false,
      },
      'check:mobile-android-obfuscation': {
        // Postcondition for a minified Android release: assert R8 actually ran
        // and actually renamed things, by reading its own mapping.txt. A grep for
        // the gradle property passes even when the property name is wrong for the
        // template, which is the failure that put Google Play at Obfuscation 1%
        // in the first place. Only meaningful after a release build, so it runs
        // inside the native workflows rather than in ci.yml.
        command: 'tsx scripts/mobile-android-obfuscation-check.ts',
        cache: false,
      },
      'check:mobile-fingerprint-inputs': {
        command: 'tsx scripts/mobile-fingerprint-inputs-check.ts',
        cache: false,
      },
      'check:mobile-patches': {
        command: 'tsx scripts/mobile-patches-check.ts',
        cache: false,
      },
      'check:mobile-variants': {
        // Guards against raw theme-variant magic-string compares regrowing in
        // mobile components — they must route through selectByVariant /
        // createVariantComponent / a theme.* token (see theme/variants/README.md).
        command: 'bash scripts/mobile-variant-guard.sh',
        cache: false,
      },
      'check:mobile-platform-imports': {
        // Guards @expo/ui platform-specific imports to their platform file:
        // @expo/ui/swift-ui only in *.ios.{ts,tsx}, @expo/ui/jetpack-compose only
        // in *.android.{ts,tsx}. A misplaced import crashes the other platform at
        // runtime ("Unable to get view config"). The .oxlintrc.json rule isn't
        // enforced by `vp check` (reduced ruleset), so this is the real backstop.
        command: 'bash scripts/mobile-platform-imports-check.sh',
        cache: false,
      },
      'check:mobile-offline-sync-imports': {
        // Guards the offline-sync adapter boundary: the engine's drain/scheduler/
        // pull entry points must be imported via src/offline/offline-sync-adapter
        // (which binds the connectivity probe + platform triggers), never from
        // '@boardsesh/offline-sync' directly. Like the platform-imports guard,
        // the .oxlintrc.json rule isn't enforced by `vp check`, so this is the
        // real backstop.
        command: 'bash scripts/mobile-offline-sync-imports-check.sh',
        cache: false,
      },
      'check:mobile-bundle': {
        command: 'bash scripts/mobile-bundle-check.sh',
        cache: false,
      },
      'check:mobile-web-bundle': {
        command: 'bash scripts/mobile-web-bundle-check.sh',
        dependsOn: ['mobile:web-runtime:install'],
        cache: false,
      },
      'check:mobile-simulator': {
        command: 'bash scripts/mobile-simulator-check.sh',
        cache: false,
      },
      'mobile:ios': {
        command: 'tsx scripts/mobile-ios-run.ts',
        cache: false,
      },
      'mobile:profile:ios': {
        command: 'tsx scripts/mobile-profile-ios.ts',
        cache: false,
      },
      'mobile:profile': {
        command: 'tsx scripts/mobile-profile.ts',
        cache: false,
      },
      'mobile:screenshot': {
        command: 'bash scripts/mobile-screenshot.sh',
        cache: false,
      },
      'mobile:screenshots': {
        command: 'tsx scripts/mobile-screenshots.ts',
        cache: false,
      },
      // The record/replay backend the store capture points the app at, so the
      // screenshots are a pure function of the JS bundle rather than of what
      // PROD happened to answer. See docs/qa/mobile-screenshot-fixtures.md.
      'mobile:screenshot-backend': {
        command: 'tsx scripts/screenshot-backend.ts',
        cache: false,
      },
      // Fold the per-shard fixture sets a recording fan-out produced into the
      // single snapshot published to dev storage. See docs/qa/mobile-screenshot-fixtures.md.
      'mobile:screenshot-fixtures-fetch': {
        command: 'tsx scripts/screenshot-fixtures-fetch.ts',
        cache: false,
      },
      'mobile:screenshot-fixtures-publish': {
        command: 'tsx scripts/screenshot-fixtures-publish.ts',
        cache: false,
      },
      'mobile:screenshot-fixtures-merge': {
        command: 'tsx scripts/screenshot-fixtures-merge.ts',
        cache: false,
      },
      // Replace every climber but the recording account with a stable stand-in
      // across an already-recorded set. The recorder does this itself now; this
      // is the one-off for a set recorded before it did (and the `--check` a
      // downloaded recording artifact should pass). See
      // docs/qa/mobile-screenshot-fixtures.md.
      'mobile:screenshot-fixtures-pseudonymise': {
        command: 'tsx scripts/screenshot-fixtures-pseudonymise.ts',
        cache: false,
      },
      'mobile:build-sim-app': {
        command: 'tsx scripts/mobile-build-sim-app.ts',
        cache: false,
      },
      'mobile:android-shots': {
        command: 'tsx scripts/mobile-android-shots.ts',
        cache: false,
      },
      'mobile:ios-shots': {
        command: 'tsx scripts/mobile-ios-shots.ts',
        cache: false,
      },
      'mobile:android-doctor': {
        command: 'tsx scripts/mobile-android-doctor.ts',
        cache: false,
      },
      'mobile:android-apk': {
        command: 'tsx scripts/mobile-android-apk.ts',
        cache: false,
      },
      'check:screenshot-dimensions': {
        command: 'tsx scripts/assert-screenshot-dimensions.ts',
        cache: false,
      },
      // Content gate run right after the dimension gate in ios-finalize, before the
      // automatic App Store Connect upload: an absolute byte floor plus a ratio
      // against the last published baseline (scripts/assert-screenshot-content.ts),
      // mirroring the blank/mid-load checks the Android capture job already has.
      'screenshot:frame': {
        command: 'tsx scripts/frame-screenshots.ts',
        cache: false,
      },
      'store:creatives': {
        command: 'tsx scripts/app-store-creatives.ts',
        cache: false,
      },
      'screenshot:assert-content': {
        command: 'tsx scripts/assert-screenshot-content.ts',
        cache: false,
      },
      // Probe gate for the iOS screenshot fan-out: compares one freshly captured
      // shard against the stored baseline (scripts/compare-screenshots.ts).
      'screenshot:compare': {
        command: 'tsx scripts/compare-screenshots.ts',
        cache: false,
      },
      // Packs / publishes / fetches the `screenshots-baseline` prerelease assets
      // the compare above reads (scripts/screenshot-baseline.ts).
      'screenshot:baseline': {
        command: 'tsx scripts/screenshot-baseline.ts',
        cache: false,
      },
      // Decides whether the probe's single pixel-compared shard should be
      // overridden and the full 12-shard capture forced anyway, based on
      // changed-file paths the probe shard itself can't see (locale-only or
      // iPad-only changes). See scripts/screenshot-probe-scope.ts.
      'screenshot:probe-scope': {
        command: 'tsx scripts/screenshot-probe-scope.ts',
        cache: false,
      },
      // The verdict of mobile-e2e-gate.yml: reads each job's result and prints
      // the one line and the table. See docs/qa/mobile-e2e-gate.md.
      'mobile:e2e-gate-verdict': {
        command: 'tsx scripts/mobile-e2e-gate-verdict.ts',
        cache: false,
      },
      'mobile:publish': {
        command: 'tsx scripts/mobile-publish.ts',
        cache: false,
      },
      'mobile:upload-sourcemaps': {
        command: 'tsx scripts/mobile-upload-sourcemaps.ts',
        cache: false,
      },
      'mobile:upload-dsyms': {
        command: 'tsx scripts/mobile-upload-dsyms.ts',
        cache: false,
      },
      // Reads the BUILT app, not the manifests: asserts every embedded framework
      // exports the symbols its siblings bind against. Needs a .app argument and
      // macOS `nm`, so it lives here rather than in the check:mobile-* wall that
      // `vp check` runs on Linux. See scripts/mobile-framework-abi-check.ts.
      'mobile:abi-check': {
        command: 'tsx scripts/mobile-framework-abi-check.ts',
        cache: false,
      },
      'mobile:ota-setup': {
        command: 'tsx scripts/mobile-ota-setup.ts',
        cache: false,
      },
      'mobile:ota-health-check': {
        command: 'tsx scripts/mobile-ota-health-check.ts',
        cache: false,
      },
      // Reads /branch_lists exactly as a device does (no credentials — it is a
      // device endpoint) to say why "Test a PR" is empty: surfing off, or on but
      // no branch matches this runtimeVersion. See scripts/mobile-ota-surf-doctor.ts.
      'mobile:ota-surf-doctor': {
        command: 'tsx scripts/mobile-ota-surf-doctor.ts',
        cache: false,
      },
      // Installs a release build on a booted simulator or emulator, pinned to
      // an update branch, launches it twice and fails unless the second launch
      // ran the update staged for the given commit. No credentials.
      // See scripts/mobile-ota-boot-check.ts + docs/operations/mobile-ota-updates.md.
      'mobile:ota-boot-check': {
        command: 'tsx scripts/mobile-ota-boot-check.ts',
        cache: false,
      },
      'mobile:ota-rollback': {
        command: 'tsx scripts/mobile-ota-rollback.ts',
        cache: false,
      },
      'mobile:preview-build': {
        command: 'tsx scripts/mobile-preview-build.ts',
        cache: false,
      },
      'mobile:dev-client-build': {
        command: 'tsx scripts/mobile-dev-client-build.ts',
        cache: false,
      },
      'mobile:make-dev-icons': {
        command: 'tsx scripts/mobile-make-dev-icons.ts',
        cache: false,
      },
      'mobile:onboarding-assets': {
        command: 'tsx scripts/mobile-onboarding-assets.ts',
        cache: false,
      },
      'testflight:feedback-issues': {
        command: 'tsx scripts/testflight-feedback-to-issues.ts',
        cache: false,
      },
      'discord:feedback-scan': {
        command: 'tsx scripts/discord-feedback-scan.ts',
        cache: false,
      },
      // Cloudflare config-as-code for the boardsesh.com zone (DNS proxied flag,
      // the edge-cache rules and the WAF crawler rules). Dry-run by default;
      // forward `-- --apply` (and optionally `--allow-zone-ssl`) to converge.
      // See scripts/cloudflare-apply.ts + docs/operations/cloudflare.md.
      'cf:apply': {
        command: 'tsx scripts/cloudflare-apply.ts',
        cache: false,
      },

      // Railway config-as-code for the OTA project (the server image, deploy
      // settings, domains, variables and the ClickHouse retention check). Dry-run
      // by default and exits non-zero on drift; forward `-- --apply` to converge,
      // and `--allow-image-change` to let it roll a new server image.
      // See scripts/railway-apply.ts + docs/operations/railway.md.
      'railway:apply': {
        command: 'tsx scripts/railway-apply.ts',
        cache: false,
      },

      // xprem control plane as code: the production channel's branch and Branch
      // Surfing, and the long-lived branches and their protection. Plans by
      // default and exits non-zero on drift; forward `-- --apply` to converge.
      // Never deletes and never touches a per-PR preview branch.
      // See scripts/ota-apply.ts + docs/operations/mobile-ota-updates.md.
      'ota:apply': {
        command: 'tsx scripts/ota-apply.ts',
        cache: false,
      },

      // Read and steer per-update rollouts on the xprem server: status, set,
      // finish, revert, health. Needs the dashboard admin login.
      // See scripts/mobile-ota-rollout.ts + docs/operations/mobile-ota-updates.md.
      'ota:rollout': {
        command: 'tsx scripts/mobile-ota-rollout.ts',
        cache: false,
      },

      'ota:stable': {
        command: 'tsx scripts/mobile-ota-stable.ts',
        cache: false,
      },

      // The throwaway-branch proof for rollouts: publishes synthetic updates to
      // the `pr-rollout-proof` scratch branch under a runtime version no binary
      // has, runs start / set / finish / revert against the LIVE server and
      // prints what it did. Needs the admin login and the publish token. Run it
      // through .github/workflows/ota-rollout-proof.yml, not from a laptop.
      // See scripts/ota-rollout-proof.ts + docs/operations/mobile-ota-updates.md.
      'ota:rollout-proof': {
        command: 'tsx scripts/ota-rollout-proof.ts',
        cache: false,
      },

      // Read-only: downloads the public dashboard bundle and checks that every
      // admin API path scripts/lib/xprem-admin.mts calls is still in it. No
      // login. Run it after an xprem upgrade; the daily drift workflow does.
      'ota:api-probe': {
        command: 'tsx scripts/ota-admin-api-probe.ts',
        cache: false,
      },

      // Reports newer xprem releases — stable and prerelease tracked separately so
      // a beta never displaces a stable upgrade — and rewrites the repo onto one
      // with `-- --write <version>`. Drives .github/workflows/ota-image-bump.yml.
      // See scripts/ota-image-bump.ts + docs/operations/railway.md.
      'ota:image-bump': {
        command: 'tsx scripts/ota-image-bump.ts',
        cache: false,
      },

      // --- Dev servers ---
      'dev:mobile': {
        command: 'tsx scripts/mobile-dev-start.ts',
        cache: false,
      },
      // A fake WLED controller on this machine, for testing spray-wall LEDs
      // without hardware. Pass `-- --leds 120 --port 8090` to change the strip.
      'dev:wled-sim': {
        command: 'tsx scripts/wled-simulator.ts',
        cache: false,
      },
      'dev:mobile:web': {
        command: 'tsx scripts/dev-orchestrator.ts --expo-web',
        dependsOn: ['db:up', 'mobile:web-runtime:install'],
        cache: false,
      },
      // Static-export variant of dev:mobile:web: bakes the export with the
      // Tailscale origin inlined and serves it at /app — robust on loaded
      // machines (no Metro cold-bundle race) and prod-parity, at the cost of
      // fast refresh for mobile code (re-run to pick up mobile changes).
      'dev:mobile:web-static': {
        command: 'bash scripts/dev-expo-web-static.sh',
        dependsOn: ['db:up'],
        cache: false,
      },
      'dev:backend': {
        command: 'pnpm --filter boardsesh-backend run dev',
        dependsOn: ['db:up'],
        cache: false,
      },
      'dev:web': {
        command: 'pnpm --filter @boardsesh/web run dev',
        dependsOn: ['db:up'],
        cache: false,
      },
      dev: {
        command: 'tsx scripts/dev-orchestrator.ts',
        dependsOn: ['db:up'],
        cache: false,
      },

      // --- E2E testing ---
      'test:e2e': {
        command: 'TEST_USER_EMAIL=test@boardsesh.com TEST_USER_PASSWORD=test pnpm --filter @boardsesh/web run test:e2e',
        dependsOn: ['db:up'],
        cache: false,
      },
      'test:e2e:setup': {
        command: 'true',
        dependsOn: ['db:up'],
        cache: false,
      },
      // Partner OAuth journey (#6981 F18): starts its own backend and www with
      // partner OAuth on, behind a local edge that answers as the production
      // hosts, and drives register → consent → sync → disconnect in Chromium and WebKit
      // with PARTNER_OAUTH_MODE=allowlist; then a second stack with `open` drives
      // email proof → console registration → consent → disconnect in Chromium.
      // Both passes always run; extra arguments reach both. See
      // scripts/partner-oauth-e2e.ts and docs/integrations/integration-platform.md,
      // "End-to-end journey".
      'test:e2e:partner-oauth': {
        command: 'tsx scripts/partner-oauth-e2e.ts',
        dependsOn: ['db:up'],
        cache: false,
      },
      // Browser-session harness (#7596, B7a): www and the Expo web app on two
      // HTTPS subdomains of one parent domain, in Chromium and WebKit, against
      // the real backend and database. See scripts/browser-session-e2e.ts and
      // docs/auth/better-auth-browser-session.md, "Browser-session e2e harness".
      'test:e2e:browser-session': {
        command: 'tsx scripts/browser-session-e2e.ts',
        dependsOn: ['db:up', 'mobile:web-runtime:install'],
        cache: false,
      },
      // Expo-web smoke: boots the full expo-web stack (backend + Next proxy +
      // Metro web) via the dev orchestrator and runs the `expo-web-smoke`
      // Playwright project against it. See scripts/expo-web-e2e.ts.
      'test:e2e:expo-web': {
        command: 'tsx scripts/expo-web-e2e.ts',
        dependsOn: ['db:up', 'mobile:web-runtime:install'],
        cache: false,
      },

      // --- Post-deploy production smokes ---
      // Read-only reachability checks against a deployed host. Run by
      // production-deploy.yml after each deploy; safe to run by hand against
      // production or a preview (`vp run smoke:production -- --base https://…`).
      // Never cached — the point is to observe the live deploy, not to memoise
      // an answer from the last one.
      'smoke:production': {
        command: 'tsx scripts/production-smoke.ts',
        cache: false,
      },
      // Browser boot check for app.boardsesh.com — proves the bundle evaluates
      // and React mounts, which the curl smoke in production-deploy.yml cannot
      // see. Uses its own Playwright config (no globalSetup, no webServer) so
      // it can never seed or sign in against a production host.
      // To point this at a preview instead, run playwright directly with
      // PLAYWRIGHT_TEST_BASE_URL set — the config requires it and says so.
      'smoke:app-boot': {
        command:
          'cd packages/web && PLAYWRIGHT_TEST_BASE_URL=https://app.boardsesh.com vp exec playwright test --config=playwright.production.config.ts',
        cache: false,
      },
    },
  },
});
