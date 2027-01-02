# CLAUDE.md

Guidance for Claude Code working in this repo.

## Project Overview

Boardsesh is a monorepo. Next.js 16 web app + React Native (Expo) mobile app for controlling Kilter / Tension / MoonBoard climbing boards. Adds queue management and real-time collaborative control on top of Aurora Climbing's software.

## Project Rules

- Backend work belongs in `packages/backend` (GraphQL), not in the Next.js app. We are slowly moving REST/server logic out of `packages/web`.
- Work autonomously end-to-end: backend + frontend + QA. Don't stop at "API is ready but UI isn't updated."
- Use subagents for grunt work: Sonnet for bounded, mechanical work (copy, i18n, docs, simple tests), Opus for anything with correctness risk (concurrency, data, sync, security, native). Pair every implementation subagent with a QA/reviewer subagent.
- No AI-generated images. Real photos or diagrams only.
- No buzzwords. Concrete numbers, plain language.
- Default to action. Full autonomy except no data deletion without asking.
- **Final public iOS App Review submission is always the release owner's click in App Store Connect.** Agents may prepare native builds, tester delivery, store drafts, and read-only submission plans, then hand off the exact version, build number, source SHA, and readiness results. Never submit the app version through an API, CLI, or workflow, or enable `STORE_AUTO_SUBMIT`. Instructions such as "ship", "release it as a patch", or full autonomy do not change this boundary. `workflow_dispatch` is an API trigger an agent can invoke, not proof of human approval. Automatic TestFlight beta review remains allowed.
- **Bluetooth changes require a Fable or Astra review.** Any change touching Bluetooth/BLE code — `packages/shared/ble-protocol/`, the portable protocol packages (`packages/shared/ble-core/` and `packages/shared/*-ble-protocol/`), `packages/mobile/src/lib/ble/`, `packages/mobile/modules/live-activity/ios/`, or the web Bluetooth LED control in `packages/web` — must be reviewed by Fable or Astra before merge.

## Source file length

Keep hand-written source and tests **at most 500 physical lines**, including comments and whitespace. Aim for 200–300 when that fits one responsibility. Larger existing files warn when edited and cannot grow. A focused edit can leave the size unchanged. Every reduction lowers the next ceiling until the file reaches 500.

- Search for an existing home first. Name the responsibility and check dependency direction before extracting it. Keep pure domain logic separate from platform I/O, state with its owner, and tests grouped by behaviour.
- Preserve public imports, behaviour and performance. Verify with focused tests before and after. Avoid numbered fragments, catch-all utilities, prop plumbing, compressed formatting and removing useful comments to meet the cap.
- Pre-commit checks the formatted index against HEAD. CI compares the merge result to the PR base or the pushed tree to its predecessor. Git-detected renames retain their ceiling. Copies start at 500. The checker excludes generated outputs, vendored bundles, migrations, docs and data.
- Run `vp run check:file-length` for staged changes, append `-- --base REF` for committed changes against REF or `-- --report` for the HEAD inventory. Track cleanup in [#8603](https://github.com/boardsesh/boardsesh/issues/8603).

## Conventional Commits (mandatory)

- Write every agent-authored commit and PR title as `type(scope): description`, at most 100 characters. Use an allowed scope such as `mobile`, `ble-core`, `kilter-ble-protocol`, `mcp` or `npm`, or omit the scope. See [Contributing](CONTRIBUTING.md#conventional-commits).
- Choose the PR title for the combined change. It drives npm versioning and What's New. Use `feat` for minor, `fix` or `perf` for patch, and mark breaking changes with `!` (e.g. `feat(ble-core)!: replace the transport interface`). Explain migration in a `BREAKING CHANGE:` footer.
- Before pushing, run `vp run check:commit-message -- --range "origin/$BASE_BRANCH..HEAD"` and `vp run check:commit-message -- --pr-title "$PR_TITLE"` with the actual base and title, even if hooks are unavailable. Fix your own violations. Every PR title must pass `conventional-pr-title`. Individual commit checks are advisory in CI.

## PR Lifecycle (mandatory)

We'll always create a PR, never asks if a PR should be created, open as a draft. After every PR is created, **always** subscribe to PR feedback until the PR is merged or closed.

- **CI failures**: diagnose and push a fix. Retry until green. If a failure is genuinely out of scope, explain and block on the user.
- **Merge conflicts**: rebase the topic on its actual PR base and `git push --force-with-lease` to the topic only. Keep maintenance PRs on their platform release branch.
- **Review feedback**: fix minor, cosmetic, and style comments autonomously and push. For correctness disagreements, architectural changes, or ambiguous instructions, use `AskUserQuestion` before acting.
- **Release notes**: every PR description must include the `## Release Notes` section from the PR template. Write in climber voice — describe what the user gets, not what the code does. Internal-only changes (refactor, CI, deps, tests) tick the template's **"No release note needed"** checkbox — `scripts/check-release-notes.ts` looks for that checkbox or the `skip-changelog` label, and rejects the bare word `none` as an empty section.
- **Test plan + Risk**: every PR description carries a `## Test plan` and a `## Risk` section (template). Testers read the plan word for word in the mobile app, so write it for a distracted reader on a phone: 1–5 numbered steps, each one action then what they should see ("You tab → Log a tick → field grows"), 12 words or fewer per step, no preamble. **Write what a tester taps and sees, never what you ran** — no commands, no repo paths, no CI log steps; the gate rejects them, and author-side verification belongs in the Summary. "1. CI green." is the whole plan for an internal change. Risk is `Risk: N/5 — why` (1 docs/CI/deps · 3 new screen or resolver · 5 BLE/OTA/migrations). `pr-test-plan.yml` fails without both; testers' verdicts come back as `qa-approved` / `qa-declined` labels. See `docs/qa/crowdsourced-qa.md`.
- **Ready to merge signal**: once CI is green, no unresolved review comments remain, and there are no conflicts, remove the draft status from the PR marking it ready for review. **An empty check list is not green** — "zero failures, zero pending" is the same shape as "CI never ran" (#4758). Confirm `ci-status` actually reported on the head SHA before calling a PR ready: `gh pr view <n> --json statusCheckRollup --jq '.statusCheckRollup | length'` returning 0 means nothing is attached. Recovery ladder: `docs/qa/ci-required-checks.md`.

## Monorepo Structure

```
/packages/
  /web/             # Next.js web application
  /mobile/          # React Native (Expo) mobile application
  /backend/         # WebSocket backend for party mode (graphql-ws)
  /mcp/             # Local stdio training MCP, OAuth login and SQLite logbook cache
  /shared-schema/   # Shared GraphQL schema and TypeScript types
  /board-constants/ # Generated Aurora board catalogue (sizes, layouts, sets, holds), grade colours, difficulty bands
  /shared/
    /play-view/     # Play-drawer logic (queue nav, tick utils, grade display)
    /queue/         # Queue state machine (reducer, types, event utils)
    /board-config/  # Board metadata, hold maps, angle tables
    /board-look/    # The Aura board look as data: tuning constants + the render-config fields they produce
    /board-react/   # Renderer-agnostic BoardProvider + logbook/tick hooks (useSaveTick/useUpdateTick/useDeleteTick)
    /offline-sync/  # Offline sync engine: mutation outbox + drainer, pull client, SQLite DDL (platform I/O injected)
    /profile-stats/ # Pure climbing-stats aggregation for the You page / profile (chart builders, deriveProfileViewModel)
    /ble-protocol/  # Bluetooth LED control protocol
    /video-compare/ # Compare tries: one clock for two videos lined up on the same moves, plus the playback engine
    /video-edit/    # A climb video's trim, sound and cover as data: limits, nudges, spoken values, what is posted, reading it back
    /long-tasks/    # Long-running tasks as data: states, progress maths, the shared system card, when to notify, the task registry
  /db/              # Shared database schema, client, migrations (drizzle)
```

## Shared Packages (Web ↔ Mobile)

Code reuse between web and mobile is the highest priority when adding cross-platform features. Before writing platform-specific logic, check whether the same behaviour already exists on the other side and extract the shared part into `packages/shared/`.

- **One responsibility per package.** Name packages after what they do (`@boardsesh/queue`, `@boardsesh/play-view`). No mega-`@boardsesh/shared`.
- **Default to pure TS; renderer-agnostic React goes in dedicated `*-react` packages.** Most shared packages stay pure TS (types, pure functions, constants, state machines) with no React at all. When web and mobile would genuinely share React hooks / context / reducers, put them in a `@boardsesh/*-react` package (e.g. `@boardsesh/queue-react`, `@boardsesh/board-react`) that lists `react` as a `peerDependency`. Such packages must stay renderer-agnostic — **no** `react-dom`, `next`, DOM globals, or MUI (web); **no** `react-native` host components or Expo APIs (mobile). Inject every platform I/O (GraphQL clients, storage, navigation, toasts) as parameters.
- **No circular deps.** Shared packages may depend on other shared packages, never on `web`, `mobile`, or `backend`.
- **Extract, don't duplicate.** When porting a web feature to mobile, pull the business logic into a shared package and update web to import from it in the same PR.
- **Tests live next to the code** in `src/__tests__/`.

## Commands

Toolchain is [Vite+](https://viteplus.dev) (`vp`), which manages the package manager for you — `vp install` downloads the pnpm pinned in `packageManager` and drives it. **Never use `pnpm run`, `npm run`, `npx`, or a raw `pnpm install` for validation** — they bypass the unified config and can mutate `pnpm-lock.yaml`. Use `vp exec <bin>` for a workspace binary and `vp dlx <pkg>@<ver>` for a pinned remote one. The only sanctioned non-`vp` invocations are `vp exec drizzle-kit generate` (migrations) and `pnpm --filter boardsesh-backend run start` (prod backend).

Use `vp check` or `vp run typecheck` to validate — **not** `vp run build` (build interferes with the dev server). `vp check` runs lint + format (the staged pre-commit hook calls `vp check --fix`). Run `vp run typecheck` before pushing.

Rust (`tsrs`) is the default for typechecks, compiler builds, watch mode and type-aware lint, including pre-commit. Use `vp run typecheck:<package>` for a scoped check or `vp exec tsrs --noEmit -p packages/mobile` for an uncached compiler run. Reserve `vp exec tsc` for explicit compatibility checks.

Common commands:

- `vp check` — format + lint (canonical validation; pre-commit)
- `vp test` / `vp test run --reporter=agent` — tests (always use `--reporter=agent` to save context)
- `vp test run --project web|backend|mobile` — scope tests. **`--project` MUST come after `run`.** `vp test --project mobile run` (flag before `run`) silently treats the name as a filename filter and runs ~1 file — a false green. Prefer the footgun-proof aliases `vp run test:mobile` / `vp run test:web`.
- `vp run dev` — start DB + backend + web
- `vp run dev:mobile` — start mobile dev server (Metro)
- `vp run dev:mobile:web` — start the env-gated Expo browser app behind Next at `/app`
- `vp run db:up` / `vp run db:migrate` / `vp run db:studio`
- `vp run build`, `vp run typecheck` (+ `:web`, `:backend`, `:mobile`, `:db`, `:shared`)
- `vp run check:i18n` — fails on hardcoded English strings under `packages/web/app/`
- `vp run check:mobile-bundle` — headless Metro bundle check (Linux-safe)
- `vp run check:mobile-web-bundle` — export the Expo browser app and verify the shell/WASM assets
- `vp run check:mobile-simulator`, `vp run mobile:screenshot` — macOS only
- `vp run mobile:ios` — local Expo iOS build with the shared Boardsesh Xcode cache
- `vp run mobile:publish` — EAS Update for current branch
- `vp run ota:apply` — plan the xprem control plane against `infra/ota/config.ts` (`-- --apply` to converge); needs the dashboard admin login
- `vp run ota:rollout -- status|set|finish|revert|health` — read and steer per-update rollouts; needs the dashboard admin login
- `vp run ota:api-probe` — check the live dashboard bundle still has every admin API path our tools call; no login
- `vp run test:e2e` — Playwright; auto-starts the dev DB + web server
- `vp run test:e2e:expo-web` — Expo-web smoke; boots the full expo-web stack (backend + Next proxy + Metro web) via the dev orchestrator and runs the `expo-web-smoke` Playwright project against it (heavy; the E2E workflow's `expo-web-smoke` job runs it nightly at 15:23 UTC, posting to the Discord deploy channel when that run fails, and on a manual dispatch, not per-PR CI — run locally for pre-push confidence). See `scripts/expo-web-e2e.ts`.

### Database

- **`vp run build:db` first, then `vp exec drizzle-kit generate`** from `packages/db/` to create migrations. `drizzle.config.ts` reads `./dist/schema/index.js`, so generating against a stale build diffs the OLD schema against the CURRENT snapshot and emits `DROP COLUMN` / `DROP TYPE` for everything the build lacks — **and exits 0**. **Always read the generated `.sql` before committing**; for a single index it is one line, and any `DROP` you did not intend means the build was stale. **Never hand-write migration SQL** — it must be in `_journal.json`, which `drizzle-kit generate` updates for you.
- **When main takes your migration number, run `vp run db:renumber`** — it rebases onto main, moves the migration to the next free number and keeps your SQL. CI usually does it for you: PRs adding a migration get the `db-migration` label, and a merge to main fans out a renumber for every stranded PR. `vp run check:db-migrations` guards the folder on every PR. Full details, including why the bot sometimes hands it back: `docs/operations/db-migrations.md`.
- Dev DB is a pre-built image (`ghcr.io/boardsesh/boardsesh-dev-db`) with all board data, a test user (`test@boardsesh.com` / `test`), and seed data. Reset: `docker compose down -v && vp run db:up`. Its board catalogue is loaded from the nightly board snapshots at build time (`packages/db/scripts/load-board-snapshots.ts`), not from Aurora APKs — see `docs/data/board-snapshots.md`.

### Database hosting (Railway)

We host Postgres on Railway but treat it as portable. No Railway-specific addons, env vars, build steps, or schema mutations via dashboard. `pg_dump`/`pg_restore` must be sufficient to lift-and-shift. Same rule for object storage / video / analytics: prefer S3-compatible APIs, OpenTelemetry exporters, standard connection strings. Exit runbook: `docs/operations/database-portability.md`.

## GitHub Issue Fix Workflow

When the request references an issue ("fix issue #N", "this GH issue", a bug link):

1. **Fetch the latest PR base and start a fresh worktree.** Use `origin/main` except for a requested maintenance PR against a protected platform release.
2. **Plan before implementing.**
3. **Pre-commit hook must pass** — fix underlying issues, no `--no-verify`.
4. **Write a QA notes file before starting the dev server.** `.boardsesh/qa-notes.md` is the default path the orchestrator auto-detects and injects for `curl http://localhost:3000/api/internal/dev-metadata` to confirm (dev-only; no in-app surface). Write it for the person testing, not as a record of what you did: the pages/flows to exercise, what they should see, and the edge cases worth poking. No commands, no file paths, no summary of your own verification. For an alternate path, pass `vp run dev -- --qa-notes-file <path>`. **Never start the dev server for an issue fix without QA notes.**
5. **Start the dev server with `vp run dev`** (web) or `vp run dev:mobile` (mobile). Confirm the startup log shows `[dev] QA notes: <path>`. For mobile, the orchestrator surfaces QA notes in the `DevMetadataPanel` (Settings › Developer); Metro output is tee'd to `.boardsesh/mobile-metro.log`.
6. **Tell the user the URL in one message** — whatever the server prints (typically `http://localhost:3000`). Don't paste the QA plan into chat; it's already in the file and the app.
7. **Always open a PR** once validated.

Ad-hoc edits and direct feature requests don't trigger this workflow. If the user opts out of a step, respect that for the current task only.

## Documentation

- `docs/integrations/local-training-mcp.md` — local training MCP installation, OAuth, SQLite sync, workouts, and release workflow.

- `docs/qa/local-board-qa.md` — local-only connected-phone/ESP32 board driving, presence/history and shared-session QA, setup, recovery and evidence limits.
- `docs/boards/wall-devices.md` — maintainer notes behind the public wall-device guide (help/wall-devices): how a controller key reads, the user-agent allowlist procedure, and what the public contract leaves out on purpose.

Read relevant `docs/` before working on the matching area; update docs when the system changes.

- `docs/backend/websocket-implementation.md` — WebSocket party session architecture
- `docs/analytics/analytics-consent.md` — analytics consent: the `@boardsesh/consent` record and merge rule (an account denial always wins, an account grant only fills a gap), the append-only `user_analytics_consent_events` table and compare-and-set `setAnalyticsConsent`, the legal basis per tracker, why backend PostHog events and Sentry carry no personal data, and the first-party `user_activity_days` MAU (write path, platform header, daily snapshot, 13-month retention)
- `docs/operations/static-assets.md` — immutable static asset publishing, historical URL preservation, and the staged R2 CDN cutover and rollback runbook
- `docs/operations/production-deploy.md` — the production deploy concurrency group, how a run parked at the Production environment gate wedges every later push, the watchdog that breaks it, and the "main has not deployed" runbook; also `WEB_DEPLOY_TARGETS` (Railway, or `none` for the web hold), the completed Vercel-to-Railway cut-over, and the web rollback runbook — including why setting the hold BEFORE a dashboard rollback is now mandatory, since the `check-rollback` probe that automated it went away with Vercel; also deployment teardown (`drainingSeconds` on both services, why it must be an unquoted number, why the backend closes its listener before the WebSocket teardown, why the web service needs no custom SIGTERM handler, and why `overlapSeconds` stays unset)
- `docs/data/boardsesh-grade.md` — Boardsesh grade: the data-science-backed universal climb grade (data sources + quirks, the empirical-Bayes model and every coefficient, validation gates, limitations, rejected alternatives, contributor roadmap)
- `docs/data/board-level.md` — a climber's level per board (#8255): the order (picked level until cleared, usual range, best trusted send, none), the one grade "At your level" adds, why only a request with a `boardUuid` uses it, which sends count as evidence, why it reads `local_grade`, who may call `levelForBoard`, and what still uses the hardest send across boards
- `docs/data/gym-map-snapshot.md` — the gym finder's cached `GET /gyms/map/v1.json`: which gyms and boards it holds (anonymous listing rules, spray and flag-gated types out, `no-store` when a flag evaluation fell back), the `src` setup-source rule shared with `UserBoard.setupSource`, the home-wall 2 dp and approximate-pin flags, how `locality` and `cc` are read from the address, what it never holds, and its TTL-only caching (process memo, ETag, Cloudflare via the og rule)
- `docs/data/aurora-location-sync.md` — how Aurora gym boards reach the map: the unauthenticated pin sync vs the authenticated per-gym wall crawl, its pacing and weekly re-read floor, why crawl failures never touch the borrowed credential, and the frozen-row rules (config preserved, missing serial filled)
- `docs/operations/user-media-storage.md` — the two Cloudflare R2 buckets behind avatars, gym images, beta thumbnails and user data exports: why R2 rather than Tigris (Tigris forbids a TLS-terminating proxy, so Cloudflare can't cache it), the named-bucket env contract, the no-ACL rule R2 forces, and historical thumbnail URL compatibility (the finished Railway-bucket migration runbook is in git history)
- `docs/data/offline-sync.md` — the offline engine (mutation outbox + drainer, pull sync, snapshot bootstrap, startup lock model) and, since #4862, the **connectivity model**: the composed store that is the single writer of `onlineManager`, the `/health/db`-confirmed backend-unreachable state, the 20 s fail-fast deadline, drainer safety during outages, the banner, and the Offline mode toggle; the same doc holds the **downgrade rule**: the app refuses a local database a newer bundle migrated, and a PR changing `packages/shared/offline-sync/src/db/migrations.ts` must tick the "previous stable bundle can read this schema" line in its description (expand first, contract a release later); `docs/data/offline-reads.md` — which screens read from SQLite vs a persisted cache vs an honest "no signal / server trouble" placard, and the auth-scoping contract every local read must satisfy
- `docs/data/aurora-sync.md` — how Tension and other Aurora logbooks and catalogs reach the database: the `interactive-import` and `routine-provider` families, the link-generation and lease fences, the shared per-board sync, and the legacy daemon behind `SYNC_DAEMON_DISABLED`
- `docs/data/kilter-sync.md` — the Kilter sibling: Keycloak token refresh (row-locked, unfenced), the PowerSync per-user stream, the REST catalog sync family with its cooldown slot, and the same daemon switch
- `docs/data/moonboard-sync.md` — the MoonBoard public-locations sync (`moonboard-locations-sync` family, daily), its stable source keys and seed adoption, and why missing credentials skip without stamping freshness
- `docs/data/moonboard-catalog-import.md` — how a MoonBoard capture reaches prod: the three scripts and their order, what each refuses to do, how to read the merge/skip counters, why withdrawn problems get unlisted but vanished ones only get reported, and what the beta-link importer deliberately does not import
- `docs/operations/pg-primary-tls-rollout.md` — the reviewed rollout for the production primary's TLS certificate: why the snakeoil certificate it served before the rollout had a published private key, the private-CA leaf it serves now, the private-CA parameters and key ceremony, the audit-install-verify order, why rollback is a digest redeploy and never `ALTER SYSTEM RESET`, the two-day slot-loss fuse behind an expiry, and the three things never to do
- `docs/operations/postgres-dr-architecture.md` — the one-page shape of production Postgres DR (with two Excalidraw diagrams): the Railway PG18 primary, the async physical slot capped at 16 GiB, the read-only homelab standby on Proxmox VM 157, the encrypted WAL-G and pg_dump backups on Unraid, the four-step manual failover, and the UPS gate that blocks promotion today
- `docs/operations/walg-dr-image.md` — the WAL-G sidecar image for the homelab DR standby: why we build it (upstream publishes none), the six contracts the ansible role enforces, why the binary must be static and declare uid 999, and the dispatch-publish plus digest-pinning loop
- `docs/operations/homelab-deploys.md` — how a main push publishes an attested `boardsesh-worker` image and the Gitea owner controls automatic deployment and recovery
- `docs/backend/background-workers.md` — worker roles, queue ownership, family schedules, and homelab deployment and rollback gates
- `docs/data/board-snapshots.md` — nightly SQLite board-catalog snapshots (export job, client bootstrap, ops runbook); `docs/data/board-snapshots-dataset.md` — the same snapshots as a public downloadable dataset
- `docs/marketing/showcase-video.md` — the homepage showcase video's app footage: `vp run video:record` (simulators, Maestro takes in `packages/mobile/.maestro/showcase/`, anchor stamping, self-check), the prod credentials it reads from env, the two-phone crew take, and re-recording after a native release; plus the render targets (`vp run video:render -- --target homepage|social|reel|app-store|play-promo|all`: the full-bleed App Preview and the Apple spec values it was built to, the Reels safe area, and the manual App Store Connect / Play / Meta upload steps)
- `docs/marketing/help-clips.md` — the /help gesture clips: the `simctl recordVideo` contract, the `HELP_CLIPS` naming table, `vp run help:convert-clips` (mp4 + webm + webp poster), the 1.5 MB budget, and how a page uses `HelpClip`
- `docs/rendering/board-art-geometry.md` — `@boardsesh/board-art-geometry`: traced hold silhouettes per board config (the frozen coordinate contract, how to regenerate, the seven capture gates, the Woods white-key path for photographic art, and the ring fallback downstream)
- `docs/design/ai-design-guidelines.md` — Velvet Send design system (mobile-canonical: palette, typography, tokens, Liquid Glass / Material variants; web now consumes it too via `@boardsesh/velvet-tokens` + the foreground/fill split — see `docs/design/web-velvet-send.md`)
- `docs/design/mobile-chrome.md` — mobile chrome metrics: the glass size ladder, tab and header bars, root header actions as native bar items, controls pinned under the bar, quick filter capsules, inline facet rows, top-bar buttons, the Material Climbs bar (split out of the design-system doc)
- `docs/design/mobile-large-screen-layout.md` — mobile large-screen layout: iPad sidebar and Apple Music model, Android tablet and web desktop adaptive widths, the persistent pane and MiniPlayer (split out of the design-system doc)
- `docs/design/mobile-motion.md` — mobile springs, timings, variant-aware motion, the haptics rules and the Queue Undo contract (timers, screen-reader focus)
- `docs/design/mobile-accessibility.md` — mobile accessibility details: Differentiate Without Color hold shapes, Large Content Viewer, brand accent asset, per-screen accessibility behaviour, device QA list
- `docs/design/web-velvet-send.md` — how `packages/web` consumes Velvet Send: dark-only, the foreground/fill violet split, token parity tests, the two border tokens
- `docs/design/velvet-components.md` — Velvet Send component catalogue in full: ShelfHeader, TextAction, InsetGroupedList, ArtRow, StatusPill, EmptyState, BoardThumbnail props, spacing numbers and accessibility rules
- `docs/qa/live-activity-push-testing.md` — APNs Live Activity push testing
- `docs/auth/keychain-namespaces.md` — the two iOS keychain namespaces behind every SecureStore key: why the v2 service exists, the v2-first read order, the freshness stamp that tells a stale v2 copy from a fresh one, the tombstone contract, what an OTA rollback and roll-forward each cost, and where phase 2 (#4128) lands
- `docs/operations/db-migrations.md` — migration numbering, `when`-not-number apply order, the collision/renumber bot, when it hands work back, and the out-of-band `CONCURRENTLY` pattern for indexing a large write-hot table
- `docs/operations/feature-flags.md` — client vs server flags, why a server gate fails closed, the resolution reasons, the `/api/internal/feature-flags` diagnostic, and the `FEATURE_FLAG_OVERRIDES` kill switch; the "Mobile flags" section covers the mobile-only catalog, multivariate flags, and precedence
- `docs/analytics/board-render-analytics.md` — the board-render event contract (issue #2202): the five surviving events (the paired board-look step events, the settings/preset events, and `Board Render Failed`), the common-props builder, why the `Climb View Opened` / `Board Pinch` / `Climb First Action` trio was retired and what that costs (`Board Render Failed` is now an absolute count — its per-view denominator is gone), and the stratification rule (never pool across `board_name` or `glow_falloff_source`)
- `docs/product/climb-later.md` — Climb later (#6002), the server half: what is on the list (`openClimbLaterSql`), the send rule worked out on read and its MoonBoard noon case, why duplicates are folded on read and never on write, what `savedAt` means on a save, a remove and a clear, why only the owner gets an answer, and why `mySmartPlaylistCounts` never returns `CLIMB_LATER`
- `docs/product/profile-activity.md` — the guest preview, per-reader logbook access, discovery feeds, shared read limits and the rollout for older clients
- `docs/product/climb-logs.md` — how the signed-in Climbers list selects logs, including a follow, an author’s note, public beta, 50 shared climbs or three verified days at the same place. Covers counts, paging, likes and replies
- `docs/product/climb-moderation.md` — reporting and hiding climbs: the `reportClimb` state machine (created / added / already_reported), join-vs-supersede, the shared weighted approval threshold, what an approved `hide` writes, which surfaces filter a hidden climb (and the four that don't), and the setter's `proposal_on_your_climb` notification
- `docs/product/comment-filter.md` — the server's word filter on every comment: what it refuses (slurs against people, threats, telling somebody to hurt themselves) and what it doesn't (swearing, climbing words), where it doesn't look (report reasons, log notes), how it reads disguised words and Chinese, `COMMENT_WORDS_REFUSED`, and how to change a list
- `docs/product/blocking.md` — blocking another climber: `blockUser` / `unblockUser` / `blockedUsers` and why every refusal looks like a missing account, what a block hides and what it takes back in one transaction, the `user_blocks` table and `notBlockedCondition`, how to add a surface, the table of every surface with where it is covered, and what is left out on purpose (admin tools, a session both already joined, counts)
- `docs/product/comment-reports.md` — reporting a comment on anything: the five reasons, why it leaves only the reporter's own sight until an admin decides, the `comment_reports` table, the admins' queue with `upTo` and `COMMENT_REPORTS_CHANGED`, what REMOVE takes away, who learns what, and `commentInSightCondition`, the read rule shared with blocks
- `docs/product/attempt-archive.md` — private videos of a climber's own tries: the on-device archive and its account fences, linked videos from the phone's library, the import wizard (Pick, Working, Check, Done) and its auto-save with Undo, the on-device check of how a video ends and what it leaves on the phone, posting and personal storage
- `docs/product/video-comments.md` — who can read and write comments on a video, when the viewer can also see the linked log’s likes and replies, how reports and deletions work and why the server never logs the text
- `docs/product/video-moderation.md` — reports on climb videos: the six reasons and the three that hide a video for everyone at once, the two limits on that (an admin's LEAVE_UP per reason, five unconfirmed hides per climber), the `review_revision` an admin's decision must match, one appeal, the Spraywall owner's say, how `worker_hidden` makes a take-down reach the Worker, deletion after 30 days, the five `climb_video_*` notices, and who learns what (only admins ever learn who reported)
- `docs/product/video-feed.md` — the feed of climb videos across climbs (`climbVideoFeed`): the bar a board type has to meet (30 videos, 8 climbers, 5 new in 14 days) and why it counts only public videos, the five groups and their reasons, why the cursor holds the rest of the list instead of a position, the one gate that checks who may watch on every page, what the queries cost, and how to add a ranker behind its own flag; the crew rings (`crewVideoRings`: followed climbers with videos of the last 14 days, and what counts as unwatched); also the app half: when Fresh beta is on Home by default, whose switch is kept, and how the player asks for pages
- `docs/product/gym-board-governance.md` — who may change a gym or a board and why: staff "Remove from gym" vs delete (delete only for synced boards and global admins), the Report a problem routing (creator → claimed-gym staff → admin queue after 14 days, no community vote in v1), claim auto-approve guardrails and the 14-day probation, the three gym listing states, and what was deliberately not built
- `docs/product/logbook-import-onboarding.md` — "Bring your logbook" backend: the offer rules and their guards (`logbookImportOffer`, shown once per account), per-brand import state (`logbookImports`, what `finishedAt` means), the arrival numbers (hardest send, go-to climb at 3 sends, grade counts), and the once-per-brand arrival push sweep, the only place the backend reads `logbook-import-onboarding`
- `docs/product/logbook-sessions.md` — how the flat and grouped Logbook feeds page through long days, when session headers appear for signed-in readers and which readable ticks count toward whole-session totals
- `docs/product/contribution-points.md` — contribution points (#8409): the science-model kinds, prices and weekly caps (boardsesh-science PR #1), the guards, the seven backend-only tables, the one worker that writes them, the rebuild (facts, plan, totals) and its runbook (standby dry run with `--baseline`, `start`, `--plan-only`, `status`), and the `CONTRIBUTION_POINTS_WRITES=off` kill switch
- `docs/product/year-recap-push.md` — the once-a-year "Your {year} on the wall is ready" push: the 1 December to 31 January window, the send hour read from when each climber usually logs ticks (19:00–22:00 UTC without one), the 50-send bar (`YEAR_RECAP_PUSH_MIN_SENDS`), `user_year_recap_pushes` (what each climber's last read found, and the claim that makes it once per climber and year), the fail-closed `year-recap-push` server flag, the count-only dry run, what an older app does with the push, and how to turn it off
- `docs/product/gym-picks.md` — Gym picks (#8915): the `gym_featured_playlists` table (no quota, a 50-per-gym abuse guard, one gym-wide order), the "New here?" rule (`shownToViewer`: signed out, or ticks on the gym's boards on fewer than 3 days, by `board_id` not `reporting_gym_id`, read through `boardsesh_ticks_board_user_idx`), `gymPicks` / `gymPickOptions` / `setGymPicks`, the fit count and shared angle, public-only on save with "Private now" rows for staff, why stale rows are hidden on read instead of deleted when a board leaves a gym, picks following a board merge, and the fail-closed `gym-picks` flag
- `docs/product/gym-notices.md` — gym notices (#3664): one short text a gym's staff show their climbers in the app, never a push, feed item or email; the `gym_notices` and `gym_notice_reports` tables, one live notice per gym (posting replaces it, 14 days, 3 posts a day, no links, the comment word filter), who may post (the gym's own staff at a gym they run, never a climber who only listed it nor our own admins, who can take one down; probation gyms included), why a notice comes down when the gym changes owner, what deleting an account takes with it, who a block or a report hides it from, the admins' queue that a gym's own staff never see, and the fail-closed `gym-notices` server flag
- `docs/product/gym-guest-wifi.md` — a gym's guest Wi-Fi: the `gym_guest_wifi` table (never a column on `gyms`), the name for any signed-in climber and the password only at the gym (a linked board heard by serial and type, or within 150 m, both of which a client can fake), the per-climber allowance in Redis that fails closed, why only the gym's own staff past probation may save it and who still waits after a handover, the one null for everything about the gym and the errors that say nothing about it, every path that deletes the row, the error and log filter for HTTP and the socket, `GYM_WIFI_SECRET`, and the fail-closed `gym-guest-wifi` server flag
- `docs/product/existing-wall-check.md` — the existing-wall check (#8151): `existingWallCandidates` (the chosen gym, its merged listings, public listed gyms within 150 m; only walls the caller can see), `createBoard`'s opt-in `existingWallCheck` recheck (`REJECT_IF_FOUND` / `CONFIRMED_SEPARATE`, the empty-acknowledgement rule, the uuid-and-kind-only `BOARD_EXISTING_WALLS` error, why it runs before the foreign-gym link bucket), the `GWAL` gym-wall advisory lock and its order before the serial lock, `UNKNOWN_BOARD_CONFIG`'s `field` / `invalidSetIds`, and what is out of scope (`linkBoardToGym`, `updateBoard`, old binaries)
- `docs/product/directory-reports.md` — Report a problem on boards and gyms: the reasons, the routing table as code (`@boardsesh/directory-moderation`), the `directory_reports` tables and their one-waiting-report-per-target-and-reason index, the API and who may read or close a report (reporters anonymous to all but global admins), every action that closes a report in the same transaction, the notices and their privacy rules, the hourly sweep (7-day reminder, 14-day admin queue) and the admin daily digest, the `directory-reports` server flag, and the board merge tool's `resolveReportsForMergedBoard` hand-off
- `docs/product/gym-claims.md` — gym claims after decision 3: the four auto-approve guards (one auto-approval per account ever, account ≥ 30 days, no other climber's board at the gym, `gym_claim_auto_approve_daily_cap`) re-checked under one advisory lock, the 14-day probation (no gym delete, synced-board delete, member removal or new admins; `GYM_CLAIM_PROBATION`, global admins exempt), `revertGymClaim` (back to SYSTEM, `revoked`, freeze cleared, members since the claim removed), the 30-day expiry of admin-path claims in the hourly sweep, the digest's revert links, the claim notices and the queue's claimant history
- `docs/product/gym-comps.md` — gym competitions (epic #8916): the seven `comp*` tables and their statuses, who is a host (gym owner/admin/editor or a `comp_staff` host row) and who is a judge (scores and checks climbers in, never edits setup), what the category `revision` guards and why entrant writes leave it, `requireCompStaff`, the fail-closed `gym-comps` server flag, the separate staff (`compSetup`) and public (`comp`) shapes and why a pending rung never reaches a non-staff reader, the ladder as a one-time copy of a playlist, the ready checks, which entrant writes each category status allows, and the caps
- `docs/product/cnc-packs.md` — CNC build packs, free for personal non-commercial walls since #8263: the order state machine (the order row is also the generation queue), the pg-boss worker roles that render previews and packs, historical Stripe orders (the webhook contract kept to reconcile old payments and refunds, the `cnc_stripe_events` idempotency gate, Stripe Tax), the legacy HTTP worker API kept for rollback (claim/heartbeat/complete/fail, the two credentials, leases and the reaper, the dictated output key), the download route and its five-minute grants, buyer artwork (the `cnc_art_assets` ownership edge vs. the order's own durable copy of key/mime, the bundled-font list mirrored from the generator, and the three gates on the worker asset route, `POST /api/cnc/art` and the allowlist SVG sanitiser, why PNG is accepted by the upload but off `artworkRules.allowedKinds`, and the orphan sweep that is still a follow-up), the regenerate runbook, the fail-closed env vars, and retiring the `cnc-packs` gate
- `docs/backend/logging.md` — backend structured logger (winston)
- `docs/operations/ci-runners.md` — CI capacity: why the org is on the GitHub Team plan and not on a cloud runner pool (the measured queue numbers, the cost table for RunsOn/Blacksmith/Depot/Ubicloud/Hetzner), the single `guards` job that replaced eleven one-minute ci.yml jobs, the queued-age `ci-lane-watchdog`, and `scripts/ci/queue-report.ts` for re-measuring; batch data jobs leave Actions via #5800
- `docs/qa/crowdsourced-qa.md` — the PR test-plan + risk gate (`@boardsesh/pr-body`, `pr-test-plan.yml`), and the tester loop that turns it into `qa-approved` / `qa-declined` labels
- `docs/qa/mobile-e2e-gate.md` — the mobile E2E gate (`mobile-e2e-gate.yml`): what each job proves and what it does not (the smokes run dev-mode JS in screenshot mode against recorded data), the `smoke` flow's route list and content pings, how to read a red run and its failure classes, dispatching it at a commit, the `GATE_JOBS` advisory-to-blocking switch, the native-crash-at-launch class and its one fresh-boot retry, and why the Discord post needs the Production environment
- `docs/qa/ci-required-checks.md` — why `ci-status` is required on main, the historical ruleset payload, dated live-policy observations, and recovery when a PR has no CI checks
- `docs/integrations/integration-platform.md` — canonical third-party integration design: Better Auth OAuth Provider in the backend, self-service registration, scoped public REST API, complete snapshot bootstrap and incremental logbook feed, connection revocation, operations, milestones, and launch gates; `docs/integrations/partner-api.md` — developer contract for registration, OAuth, logbook sync, workouts, webhooks, errors, and versioning; `docs/integrations/partner-workouts-internal.md` — workout storage, launch, mobile handling, and results; `docs/integrations/integration-consumers.md` — Sequence and DivePeaks as test cases for that one API
- `docs/integrations/board-manufacturer-sync.md` — proposal, mostly not built (for the Quantum Board only the phase 1 catalogue read and board support exist, as the proof of concept in `docs/boards/quantumboard.md`): two-way sync with a board manufacturer's own service, with Boardsesh as the only sync client (it pulls the manufacturer's API with cursors and pushes its own changes; `external_id` filled on a successful push, a scheduled job retries). Public climbs + totals for everyone, logbook/favourites/playlists for climbers who link, unlinked logbooks never; the same-climb merge rule (holds + roles + rules, earliest published wins); Boardsesh counts an ascent in its totals until a pull returns it from the manufacturer; publishing needs a connection; proposed trademark terms that do not pass to forks; the pull fallback; `docs/integrations/quantum-ewalls.md` — the Quantum Board annex: scope (XL, L, M, S first), the first ask and the lettered question list for eWalls; `docs/integrations/QUANTUM_API_SPEC.md` — what the eWalls Android 2.6.5 client calls, as notes until a contract replaces them (the Bluetooth protocol is `packages/shared/quantum-ble-protocol/docs/QUANTUM_BLUETOOTH_PROTOCOL_SPEC.md`)
- `docs/auth/better-auth-migration.md` — accepted backend-owned Better Auth migration: long-lived native/watch compatibility API, case-insensitive email identity and collision resolution, stable user/provider IDs, one credential writer, legacy-session bridging without fresh-login or revocation bypass, offline account isolation, rollback, and the linked implementation epic
- `docs/auth/better-auth-browser-session.md` — BA-05 as re-scoped by #7596: one session cookie on the shared `.boardsesh.com` domain that only login, sign-out and the one-time legacy bridge write, the 15-minute browser token, bridging of legacy cookies and its open freshness rule, one guard per browser client (drop superseded responses, reload on account change) on www and Expo web, the `AUTH_BROWSER_SESSION_MODE` switch with its backend-then-web enable order, why the browser binding design is being removed, and why Phase B is blocked
- `docs/auth/better-auth-rollout.md` — every environment variable and flag that gates epic #6975 in one table (accepted values, default, prerequisites, how to go back), the three code gates that block `auth-authority activate`, which browser-design switches #7596 deletes and must stay off, and the order to turn things on: partner OAuth stages A–D, email uniqueness, identity authority, first-party clients, NextAuth retirement
- `docs/product/workout-stages.md` — workout stages (#5379): the stage model and why stage kinds use the partner block names, why the run stays on the phone keyed by queue-item uuid and session id instead of a wire field (and what that costs: crew phones see no stages, ticks carry none), the store lifecycle (hydrate, clear on session end and sign-out, no prune so Undo works), composing blocks before Start and adding one mid-session, and what comes next
- `docs/backend/scheduler.md` — the Railway cron scheduler (`packages/scheduler`): the jobs it owns (none run on Vercel any more), env vars, Railway setup, what pauses when a job stops, and runbook
- `docs/operations/db-connectivity.md` — Postgres connect retries (what is retried and why it can't double-execute a write), the retry budgets, the `/health` vs `/health/db` split, and the auth admission pool: why it is separate, its connection budget, and how to read its slow-read log
- `docs/operations/postgres-query-costs.md` — what our Postgres queries cost under the 4 GB memory cap: the ranked list of changes that cut it (with prod, replica and estimated numbers kept apart), the recurring jobs that rewrote unchanged data, which reads could move onto the device, what was measured and rejected, and the open owner questions
- `docs/web/og-climb.md` — backend-served climb OG share cards (`GET /og/climb`: caches, env vars, timings)
- `docs/web/public-page-design.md` — the public climb page system: phone-first layout and sticky board, one CTA per screen (store first on phones because universal links mean a phone on www rarely has the app), QR attribution, the cache-safe HTML rules, the `public-page-overflow` CI gate (44px targets, 4.5:1 glyphs, no overflow), the app module's five benefits and where its real pictures come from
- `docs/operations/cloudflare.md` — the boardsesh.com Cloudflare zone: config-as-code (`vp run cf:apply`), token scopes/secrets, CI auto-apply, og edge caching
- `docs/operations/docs-site.md` — docs.boardsesh.com: Cloudflare Pages deployment, locale redirect, hold, rollback and cut-over order
- `docs/operations/railway.md` — the OTA project's Railway config-as-code (`vp run railway:apply`): what it applies vs. reports, how an xprem upgrade became a one-line PR (image + deploy + probe + automatic rollback) and why the image change needs `--allow-image-change`, the weekly stable/beta bump PRs (`vp run ota:image-bump`), why `railway.toml` cannot reach an image-sourced service, the owned-value vs. secret variable contract, and the xprem ClickHouse retention guard
- `docs/product/climb-list-rows.md` — configurable row fields, presets, synchronous preferences, preview and layout extension steps
- `docs/mobile/contributing-to-screens.md` — contributor guide for changing existing mobile screens: what we accept, how to propose a change with real screenshots, the preference checklist with the play-drawer sections and climb-row examples, JS vs native routing, review, and the fork/hosted-service line (LEGAL.md owns the policy)
- `docs/product/climb-view-options.md` — the player's View options: the Buttons tab (which buttons show, their order, Previous and next, controls above or below the board), the `resolveActionBarLayout` rule and the bars the defaults reproduce, the ⋯ stand-ins, the three MMKV keys and rollback, and how to add a button or section
- `docs/product/compare-tries.md` — Compare tries (two videos of one climb, Split or Ghost, lined up on the same moves): why it never uploads anything, how a climber saves or shares a video of two of their own tries and why nobody else's, where a pair and its video copies are kept and when they go, who sees it (signed in, on a build with the video player), how picking the same two videos finds their moves again, the expo-video habits the deck works around, and why every view that shows a frame needs `PostHogMaskView`
- `docs/product/compare-export-native.md` — the native contract for the exported comparison video: the frame rule, holds, layers, colour, limits, error codes, and the iOS and Android notes
- `docs/product/video-swiping.md` — swiping between beta videos: which list the next swipe shows and how it ends, two players at most, what is kept from page to page (place, speed, sound), who gets the finger (swipe, hold, drag, tap, double tap), likes (one request at a time, the same on every screen), what counts as watching a video and how that reaches the server, and the screen reader's way through it
- `docs/product/climb-lists-and-queue.md` — how every climb list, the player and the queue behave in the mobile app today (tap, swipe, Next, end of list, crew, persistence per surface), the inconsistencies with code references, and the target model ("play from a list, queue on purpose") with its follow-ups
- `docs/product/current-climb-outside-queue.md` — F3 (#6666) sync design: the Now slot that keeps the current climb in the flat `queue` array on the line between History and Up next, `historyCount` for when nothing is current, the shared `placeOnWall` rule that moves a queued climb instead of copying it, how the server picks `CurrentClimbChanged` vs `FullSync` (plus a same-sequence trailing event) so shipped JS and the Swift Live Activity never drift, the 100/125 History trim inside the 500 cap, the #4979 auto-send hold after 4 h, and the rollout behind `QUEUE_NOW_SLOT_PERCENT` and `queue-now-slot`
- `docs/mobile/long-running-tasks.md` — long-running tasks on the phone (posts, downloads, imports, exports): what a task record is, the engines as the source of truth, why only failed and stopped rows are saved, whose rows may show and what a sign-out takes, the `long-tasks` flag that is read once per launch, and how to write an adapter
- `docs/mobile/mobile-sheets-vs-routes.md` — mobile: which surface to use (bottom sheet vs route), with the decision tree + the hard rules (incl. why `fullScreenModal` breaks the iOS 26 native tab bar)
- `docs/mobile/mobile-visible-performance.md` — testing what the climber sees and waits for on a real phone: the probe build (`scripts/mobile-probe-kit`), the scripted scenarios for the climb list, the play drawer and launch, what each number means, the comparison rules, reference numbers from the iPhone 13 Pro, the traps (consent prompt, the privacy stream resetting offline boards, not moving the tester's database forward), and what an Android run still needs
- `docs/analytics/gym-funnel-analytics.md` — the www gym funnel event contract in `@boardsesh/analytics` (seven event names, their property sets, the QR `?src=qr&medium=` landing params, why `boardTypes` must be a joined string, and how a store link tells a poster scan from a gym-page click)
- `docs/analytics/growth-metrics.md` — the growth-dashboard contract (#5653): each population as a `$lib` + `environment` pair (native, browser app, preview, untagged legacy binaries, www, backend), the identity-split pitfall (returning climbers on a fresh install counted as newcomers, what the app did and does now, what is still unproven, the query that finds them, the cohort exclusion rule), what newcomer / bind / board-active mean, the search-to-send and activation funnels, why www `$virt_is_bot` is wrong before the `$raw_user_agent` fix, what `Install Attributed` / `install_channel` do and don't mean, the `utm_*` params www events carry, what a store link says (`buildStoreUrl`: source, medium, campaign, link id; the App Store `ct` token and the unset `NEXT_PUBLIC_APP_STORE_PROVIDER_ID`), the www crawler rule and its two arms, the spray-wall activation definition, how to count sign-ups from the two login events, the three "new people" regimes, the link-id query over `install_referrer_raw`, and the dates to annotate
- `docs/product/spray-walls.md` — spray walls: the identity mapping that makes a wall a runtime-created catalogue layout under the ninth board type (`spray`), the six side tables and the `is_listed = false` privacy rule behind every per-wall catalogue row, the canonical frame and the reset/generation rule, the per-wall caps and where their numbers are said out loud, the five places spray is deliberately excluded (board pickers, the popular-config rail, gym directory facets, the public snapshot export, sitemaps), and the ops half: reporting a wall, the admin `hidden` flag that reads as private to everyone but the owner, the 30-day photo purge, the outcomes-only telemetry and the `spray-walls` flag rollout gates; plus the training-data half (SW-20): per-wall consent that is off unless a client says yes, the three things that take a wall's whole reset family out, the admin vetting queue, and the six-hourly export with its retire-first rule
- `docs/data/similar-climbs.md` — the materialised similar-climbs index: who gets the live Jaccard query (admins) vs `board_climb_neighbors` (everyone else), the nightly `sync_seq` watermark job (settled-row watermark, `list_size` refill, per-board matrix, resumable full builds and their measured duration), the `updateClimb` invalidation, and the `--full` runbook
- `docs/data/new-benchmarks.md` — when a climb became a benchmark: the `board_benchmark_marks` ledger, the nightly diff in `refresh-recommendations` (first-run baseline, Tension/MoonBoard seeding from stats history, clear and relist, the circuit breaker), the NaN rule, the generated `{board}:{layout}:0:{angle}:new-benchmarks` playlists (Boardsesh-made lists like the cohort ones) and their Discover shelf, and the out-of-band index runbook
- `docs/data/climb-popularity.md` — the popular sort's ranking table (`board_climb_popularity`): why a side table and never a column, the hourly incremental refresh and weekly full pass, the readiness gate that keeps the old aggregation until a board is built, the walk plus fallback, and the one order change
- `docs/data/trending.md` — trending, the climbs rising on each board (`board_climb_trending`): the job ships off (`CLIMB_TRENDING_SCHEDULE=on` on the backend) and how to do the first run, the rule (7 days against 4 weeks, 28 against 8, scaled for young climbs), app ascents vs our own logs and the guards so one person, one evening, a merge or a repair never makes a rise, the breaker, the two shared ready conditions every reader must use, why New never reads `board_climb_ascent_days`, and the two lists built on it (`weekOnBoard`, `RECOMMENDED_TRENDING`, `RECOMMENDED_FRESH`): their steps, reasons, privacy and cache
- `docs/data/playlist-grade-summaries.md` — the grade band on playlist cards, Discover's grade and "Following" filters, and the layout summary that puts a synced circuit (no `layout_id`) on the layout most of its climbs are on: the `playlist_grade_summaries` side table (10th–90th percentile of rounded grade ids, null-angle rows graded at the most-repeated angle), the recompute on climb add/remove, the daily changed-rows-only refresh and its first backfill, and the band match rule
- `docs/data/cohort-playlists.md` — the Boardsesh-made playlists (Crowd Favorites, Hidden Gems, Fresh) the nightly `refresh-recommendations` job writes per board setup: the `COHORTS` table and the 25-qualifying-climbs threshold behind each row, which climbs fit a cohort (full hold set, size test skipped on MoonBoard, MoonBoard set-angle rule), the boards left out and why (Woods, spray walls, MoonBoard Fresh), attribution to the system user, first-deploy timing, where they show, and the run's cost
- `docs/web/sitemap.md` — the shard registry, the degrade-at-the-index / fail-closed-at-the-shard split, and the climb store (`sitemap_shard_refreshes` + the `sitemap_climb_urls` ordinal table the shard pages read): who refreshes it, the `?force=1` escape hatch, and why the write lock is transaction-scoped
- `docs/rendering/board-motion-lab.md` — the board motion lab: a developer screen (dev builds, testers, admins) that plays scripted swipes through alternative climb-to-climb transitions on the real GPU board, how to open it (Settings › Developer, deep link), add a variant, build it to a phone and run the Play all demo

## Architecture Overview

### Web routing

Deeply nested dynamic routes: `/[board_name]/[layout_id]/[size_id]/[set_ids]/[angle]/...`. Routes mirror `/api/v1/...`. Board names: `kilter`, `tension`. Next.js App Router — prefer server components wherever possible (queue/realtime components are necessarily client).

### Key components

The climbing UI (board provider, queue provider, play view, BLE control) moved to
the Expo app in W-16 (#4435) — www keeps marketing, account and gym surfaces only.

- **MarketingDocument** (`packages/web/app/components/marketing/marketing-document.tsx`) — static marketing roots render public chrome and load account controls asynchronously. English guides and locale homepages have separate roots from request-dependent application pages.
- **ApplicationDocument** (`packages/web/app/components/providers/application-document.tsx`) — application roots mount their provider stack and `SiteChrome`. Profile header bridges mount only on profile routes; playlist pages supply their own transport.

### Data flow

- Server components fetch initial data.
- Client components use React Query.
- API: `/api/internal/...` for server-side ops; `/api/v1/...` for the public read API (climbs, grades, slugs). The Aurora proxies are gone: W-25a (#4441) retired them, W-25b (#4443) deleted the URLs. Board login and tick logging run on GraphQL.
- State: Context + `useReducer` for complex state; URL params as source of truth for board config.

### Integration points

GraphQL-WS backend (kiosk presence, comments, notifications), Redis (pub/sub for multi-instance), IndexedDB (client persistence), Aurora API (user sync). Web Bluetooth LED control is gone — BLE lives in the mobile app and `packages/shared/ble-protocol/`.

### Types

Web types in `packages/web/app/lib/types.ts`; shared types in `packages/shared-schema/src/types.ts`; GraphQL schema in `packages/shared-schema/src/schema.ts`. Zod for API validation.

### Testing

Vitest via `vp test`. Backend tests auto-start postgres+redis via `packages/backend/docker-compose.test.yml`; set `SKIP_TEST_INFRA=1` to skip, `CI=1` for caller-provided services. `packages/db` uses Node's native test runner (`tsx --test`).

## Development Guidelines

### Important rules

- **Never use `any`.** `typescript/no-explicit-any` is `deny` everywhere. Use `unknown` or `as unknown as T`.
- **Validation goes through `vp` only** (see Commands above).
- Always prefer server-side rendering. Queue/realtime components are the exception — don't force SSR there.
- **Web uses MUI.** Always MUI components and props. Avoid the `style` prop. Always use design tokens from `packages/web/app/theme/theme-config.ts` for colours/spacing — no hardcoded values.
- Use CSS media queries for responsive design. Avoid JS breakpoint detection (`Grid.useBreakpoint()`).
- Remove dead code as you go.
- **Inputs use the raised Graphite surface** (`themeTokens.semantic.inputSurface`, #262626) with a 2px `#9784FF` focus ring — don't force white fields (`--input-*` vars in index.css are the source of truth).
- **Never hardcode user-facing strings** in `packages/web/app/**/*.tsx` — all visible text via i18n catalogs. CI runs `vp run check:i18n` and `vp run check:i18n:orphans`. Mark unresolvable dynamic lookups with `// i18n-keep namespace.dotted.key`.
- **A V-grade is never cut.** "V" always renders with its number (`V1`, `V14`), never "V…". Change the layout, not the grade: see "A V-grade is never cut" in `docs/design/ai-design-guidelines.md`.
- **Variable names describe contents.** No single-letter aliases (`r`, `x`, `s`) or vague placeholders (`data`, `info`, `temp`, `value`) outside tight loops. Destructure at the use site instead of generic aliases.
- **Drizzle ORM over raw SQL.** Use `db.select/insert/update/delete()`. Raw `sql` from `drizzle-orm` only when the query genuinely can't be expressed otherwise. Importing `sql` from `@/app/lib/db/db` (raw Neon HTTP client) is lint-blocked.
- **IndexedDB only for client-side storage.** `localStorage`/`sessionStorage` are lint-blocked (`no-restricted-globals`). Use `packages/web/app/lib/user-preferences-db.ts` for simple key-value or create a domain-specific `*-db.ts` (see `tab-navigation-db.ts`, `onboarding-db.ts`). Always SSR-guard with `typeof window === 'undefined'`. Two legitimate exceptions — both marked with `// oxlint-disable-next-line no-restricted-globals`: one-time `localStorage` migration code, and the theme pre-paint mirror (`boardsesh:colorMode`, written by `color-mode-provider.tsx`) that the root layout's init script reads synchronously before first paint since IndexedDB can't be.

### Internationalisation

Supported locales: `en-US` (root), `es` (`/es/*`), `fr` (`/fr/*`), `de` (`/de/*`), `it` (`/it/*`). Path-based detection via middleware (`packages/web/middleware.ts`). Catalogs in `packages/shared/i18n/locales/<locale>/<namespace>.json` (`@boardsesh/i18n`, shared by web and mobile). Namespaces: `common`, `marketing`, `auth`, and friends — add new ones to `ALL_NAMESPACES` in `packages/shared/i18n/src/config.ts` (web re-exports it as `SEED_NAMESPACES`; mobile ships the `MOBILE_NAMESPACES` subset).

- **Add every new key to every locale.** `catalog-completeness.test.ts` in `@boardsesh/i18n` enforces parity per namespace.
- Server: `const { t } = await getServerTranslation('marketing')`.
- Client: `const { t } = useTranslation('marketing')`.
- Internal links: `<LocaleLink>` from `@/app/components/i18n/locale-link` (not raw `next/link`). MUI: `<MuiLink component={LocaleLink} href="...">`.
- Page metadata: use `createPageMetadata({ title, description, path, locale })` for hreflang alternates.
- Inline formatting with multiple tags: react-i18next `<Trans>` (see `app/legal/legal-content.tsx`).
- Use ICU placeholders: `"greeting": "Hello {{name}}"`.
- **Don't translate** code samples in `<pre>` blocks, brand names (Boardsesh, Kilter, Tension, MoonBoard), or user-generated content.
- Linter hard-fails on `t(variable)` / `t('a' + b)` — use string literals or template literals only.

Adding a new locale: update `SUPPORTED_LOCALES` and friends in `packages/shared/i18n/src/config.ts`, add catalog dir, language switcher, sitemap.

**Spanish terminology:** Spanish translations follow a fixed glossary. Most importantly, a climbing board is **"plafón"** (masculine — _el plafón_, plural _plafones_), never "tabla"/"tablero"/"tabla de escalada" or raw English "board"; fix article/adjective agreement when you swap the word. Brand product names ("Kilter Board", "Tension Board", "MoonBoard") stay as-is. Full terminology, grammar rules, and exceptions: **`docs/i18n/i18n-spanish-glossary.md`** — follow it for every Spanish string you add.

**French terminology:** French translations follow a fixed glossary too. Most importantly, a climbing send is never **« envoyer »** — French climbers don't "send" a climb. The send status/verb is **« Enchaîné » / enchaîner**, the noun send is **« la croix »** (invariable: _dix croix_; « faire la croix » = tick it in the logbook), and lighting a climb on the wall is **« allumer »**, not « envoyer ». Attempts on a climb are « essais », never « tentatives ». Full terminology and exceptions: **`docs/i18n/i18n-french-glossary.md`** — follow it for every French string you add.

**German terminology:** German translations follow a fixed glossary. Product UI uses informal **du** and gender-star role nouns (`Routenbauer*in`). A climbing send is never **senden** — status/button is **Getoppt**, counts use **Begehung/Begehungen**, and lighting holds on the wall is **Board beleuchten**. The device is **Board** (neuter — _das Board_). Full terminology and exceptions: **`docs/i18n/i18n-german-glossary.md`** — follow it for every German string you add.

**Italian terminology:** Italian translations follow a fixed glossary. Product UI uses informal **tu**. A climb is a **blocco**. A climbing send is never **inviare** — the status/button is **Chiuso** (masculine, verb _chiudere_), counts use **ripetizione/ripetizioni**, attempts are **tentativi**, and lighting a climb on the wall is **illuminare il blocco in parete**. The device is **il pannello** (masculine). Full terminology and exceptions: **`docs/i18n/i18n-italian-glossary.md`** — follow it for every Italian string you add.

### Copy & microcopy

- Describe what the user gets, not what the feature does.
- Active verbs in CTAs. "See the feed", "Build a playlist", not "Go to..." / "View your...".
- Climber voice: "sends", "crew", "beta", "project" over "hub", "platform", "all-in-one solution".
- Empty states / error messages carry the voice too. "No one's here yet" over "No data available."
- Frame migrations and warnings around what users gain, not lose.
- Avoid AI-writing tells: em dash overuse, "not only X but Y", triple parallel structures, bolded-keyword-colon-explanation bullets, generic adjectives ("seamless", "comprehensive"). See https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing

### Trademark usage (Kilter, Tension, MoonBoard, Quantum Board)

- Capitalise correctly: **MoonBoard**, **Kilter**, **Tension**, **Quantum Board**, **eWalls**, **Walltopia**.
- Describe compatibility, not branding: "Works with Kilter" not "Kilter app". "One app for your boards" not "One app for Kilter".
- Never imply endorsement of Aurora, Moon Climbing, Walltopia, or any manufacturer. See `/legal` and `LEGAL.md`.
- Walltopia has agreed to open the eWalls API to Boardsesh. On 2026-11-26 the owner confirmed permission to use the Quantum Board trademarks, release the proof of concept and publish its catalogue snapshots (`docs/boards/quantumboard.md`). Write about Quantum Board like any other board: compatibility, not partnership. The wider naming terms proposed in `docs/integrations/board-manufacturer-sync.md` ("Names and trademarks": naming Walltopia as an integration partner, showing its logo) apply only once Walltopia confirms them in writing. Neither that permission nor those terms extend to forks.

## SEO for new web pages

Decide up front: is this a search surface (landing, public board, climb view, public profile, public setter, public playlist) or a utility surface (`/auth`, `/settings`, `/join`, `/notifications`, session flows, `/play/...`)? Default utility pages to `robots: { index: false, follow: true }`.

For indexable pages:

- Unique `title`, `description`, `alternates.canonical`, OG + Twitter metadata. No generic titles like `Profile | Boardsesh` — lead with what people search for (`Marco's Kilter Sessions | Boardsesh`).
- First server-rendered HTML must contain meaningful copy: one `h1`, descriptive paragraphs, crawlable links. No indexable spinner-only pages.
- Canonicalise filtered/sorted/paginated variants to the clean base URL. Canonicalise `/play/...` to the equivalent `/view/...`.
- Reachable via real `<a href>` / `Link href` — not `router.push` or click-handlers on `<div>`s. ≥2–3 internal links per page with descriptive anchor text.
- JSON-LD where it fits: `Organization`/`WebSite` (homepage), `BreadcrumbList` (hierarchies), `ProfilePage` (profiles).
- Add a shard (or extend one) in `packages/web/app/lib/seo/sitemap/shard-registry.ts` when adding a new public page type — `/sitemap.xml` is a `<sitemapindex>` over `/sitemaps/*.xml`. Real content timestamps, not `new Date()`.
- Keep trademark wording compatible-not-affiliative.

## Mobile Development (packages/mobile/)

React Native + Expo SDK 58, React Native 0.88, Expo Router 58, React 19.3.

### Stack

- **Routing**: `packages/mobile/app/` (Expo Router file-based)
- **Components**: `packages/mobile/src/components/` (native RN, no MUI)
- **Theme**: `packages/mobile/src/providers/theme-provider.tsx` (iOS system colors, spacing, radii)
- **Providers**: `packages/mobile/src/providers/` (auth, i18n, query, queue, theme)
- **Shared packages**: `@boardsesh/ble-protocol`, `@boardsesh/board-config`, `@boardsesh/board-constants`, `@boardsesh/queue`, `@boardsesh/shared-schema`
- **Bundler**: Metro via `packages/mobile/metro.config.js` (watches monorepo root)

### Mobile vs. web

- **Lint via `vp check`** — runs for mobile just like other packages. Use `vp run typecheck:mobile` for type-only checks.
- **Own i18n provider** at `packages/mobile/src/providers/i18n-provider.tsx`. No web i18n rules apply.
- **No web dev-server workflow** — use `vp run dev:mobile` (Metro) instead. The QA-notes-into-`/api/internal/dev-metadata` env injection is web-only (curl the route to confirm what a running dev server started with); on mobile the `DevMetadataPanel` (Settings › Developer) reads `.boardsesh/qa-notes.md` via env injection instead.
- **Styling**: `StyleSheet.create` + theme provider. No MUI, no `style`-prop avoidance rule.
- **Dev mode**: `__DEV__` global, not `process.env.NODE_ENV`.
- **Storage**: `expo-secure-store` for credentials, not IndexedDB.
- **Navigation**: Expo Router, not Next.js App Router.
- **Nothing over the climb.** Never draw status or decoration over the rendered climb. Put it beside the art: the header pill, the top bar's caption, or the action bar's row. The only exceptions (board-takeover cards, the pill's explainer, thumbnail corner badges, MoonBoard grid letters, reset zoom) are listed in "Nothing over the climb" in `docs/design/ai-design-guidelines.md`.

### Expo web

The Expo app's browser target is opt-in with `BOARDSESH_WEB=1`. Keep web-only
configuration behind that gate so native OTA fingerprints do not change.

- Use `.web.ts(x)` forks or exact Metro web shims for native modules. Do not use
  `patch-package` for browser fixes because patched dependencies affect native
  fingerprints.
- `@gorhom/bottom-sheet` is a web-only implementation detail. It may be imported
  only by `packages/mobile/src/web-shims/bottom-sheet.tsx`; native and shared code
  must keep importing `@expo/ui/community/bottom-sheet`. Expo's Vaul-based web
  sheet renders, but does not implement the gesture-lock or keyboard contracts used
  by QueueSheet and LogAscentSheet, and adds a scroll container around virtualized
  sheet content. Keep Gorhom until those flows work against Expo's implementation;
  mobile-browser keyboard behaviour remains a real-device QA gate.
  Its isolated install is in `packages/mobile/web-runtime`; `vp` installs that
  nested lock for web/typecheck tasks without exposing React Native Web to the
  native fingerprint graph. Gorhom remains banned from the native graph because
  of the Android freeze fixed in #3167.
- Browser preferences use the v3 AsyncStorage `createAsyncStorage` IndexedDB
  implementation. Never persist authentication tokens in that store.
- Platform-split native controls need a `.web.tsx` or shared fallback. Browser
  variants follow the Material visual language.

### Validation sequence

After mobile changes:

1. `vp run typecheck:mobile` — always.
2. `vp run test:mobile` (or `vp test run --project mobile`) — always. Do **not** use `vp test --project mobile run` — the flag-before-`run` order runs ~1 file (false green).
3. `vp run check:mobile-bundle` — Metro bundle check (Linux-safe; highest-value).
4. `vp run check:mobile-simulator` — macOS only; skips on Linux.
5. `vp run mobile:screenshot` — macOS only.

### Mobile performance checklist (PR review)

For any list, provider, gesture, or board-art change, confirm:

- **List virtualized?** `FlashList` / `BottomSheetFlatList`, never `.map()` in a `ScrollView`. Any `loadMore` is one page per end-reach, not a drain-until-`hasMore`.
- **Row memoized & `renderItem` deps clean?** Row is `React.memo`'d; `renderItem` is a `useCallback` whose deps have **no array `.length`** and **no inline closures**; `keyExtractor` hoisted.
- **Provider value memoized & state/actions split?** Context `value` is `useMemo`'d; a volatile array (logbook, reducer state, roster) is not bundled with the stable callbacks consumers depend on. Enforced for `packages/mobile/**` + `packages/shared/**` by `react/jsx-no-constructed-context-values` (error).
- **Per-row hook O(1)?** Reads a pre-built index (`Map`), never `array.filter`/scan per row.
- **Worklet `runOnJS` gated?** No `runOnJS(setState)` per frame — gate on a value change; mirror read JS values into shared values instead of listing them in the gesture `useMemo` deps.
- **Board overlay requested through the scheduler?** New board surfaces use `useNativeClimbRender`; `playSurface` only on the climber's current board; nothing calls `renderHoldsOverlay` directly.
- **New effect bounded?** No unbounded `loadMore` loops or per-frame state churn.
- **Sheet or modal?** Way out leading and primary trailing in the top bar, and no dismiss or commit button in the body. Bottom-pinned buttons only through `BottomActionBar` in an allowlisted decision screen or quick-commit sheet.

Full rationale + repo examples: `docs/mobile/react-native-performance.md`.

### Local iOS builds

Use `vp run mobile:ios` for local `packages/mobile` iOS builds instead of raw `expo run:ios`. The wrapper points generated `packages/mobile/ios/build` at a shared cache under `~/Library/Caches/boardsesh/xcode/packages-mobile-ios/build`, so separate git worktrees reuse the same Xcode build products. Override with `BOARDSESH_IOS_BUILD_CACHE_DIR=/path/to/cache` only when deliberately isolating a cache. Do not pass `--no-build-cache`; it clears iOS derived data and defeats the shared-cache workflow.

### App Store screenshots (cached dev-client + Metro)

`vp run mobile:screenshots` (`scripts/mobile-screenshots.ts`) drives Maestro over iOS simulators. The app it installs is a Debug **dev-client** that loads its JS from **Metro** at runtime — the screenshot behaviour (`EXPO_PUBLIC_SCREENSHOT_MODE`, theme, locale, workout) is baked into the Metro JS bundle, **not** the native binary. So the native `.app` is reusable: only the JS regenerates per run.

- Pass `--app-path <Boardsesh.app>` to install a prebuilt/cached app (CI's common path). Without it, the script builds one via `vp run mobile:build-sim-app` (`scripts/mobile-build-sim-app.ts` → `expo prebuild` + `pod install` + `xcodebuild build -sdk iphonesimulator -configuration Debug`; **not** `expo run:ios`, whose launch step hangs in CI). Use `--clean` for a deterministic from-scratch build.
- The default Apple capture is `--devices common --locales all`: iPhone 16 Pro Max, iPhone 16 Pro, iPad Pro 13-inch (M5), iPad Pro 11-inch (M5), and iPhone Duo for the store-ready app locales `en-US`, `es`, `fr`, and `de`. The Spanish app locale is written to both App Store Connect folders, `es-ES` and `es-MX`; French and German map to `fr-FR` and `de-DE`.
- The iPhone Duo shard (`--devices duo`) needs Xcode 27 with the iOS 27.1 runtime. It shoots closed on the outer display first (`app-store-duo.yaml`, 3 shots), then unfolds and shoots the inner display in landscape (`app-store-duo-inner.yaml`, 5 shots). Xcode only changes the Duo's pose from Device Hub, so `scripts/lib/ios-duo-hinge.ts` loads a small library into the simulator's SpringBoard and drives its display-swap test service; Maestro only sees the outer display, so inner shots are taken with `simctl io screenshot --display=primary-1`. Both displays go into the one `APP_IPHONE_DUO` set (fastlane 2.241.1+), inner first. Custom product pages have no Duo set.
- Captures can run against RECORDED backend responses instead of live PROD, so the shots are deterministic: `vp run mobile:screenshot-backend` (record/replay proxy; ignored recordings under `packages/mobile/screenshot-fixtures`, verified replay cache under `.boardsesh/screenshot-fixtures`). Full contract, log grammar and keying rules: `docs/qa/mobile-screenshot-fixtures.md`.
- `--fixtures record|replay` (plus `--fixtures-dir`, `--fresh`, `--no-pseudonymise`) starts that backend for the run and points the JS bundle at it; `--backend local|prod` still only names the UPSTREAM a recording proxies. Any replay miss fails the capture, and `packages/mobile/src/lib/graphql/__tests__/screenshot-fixture-drift.test.ts` checks the pinned snapshot on every PR (it also validates mobile's whole operation set against the schema). Recording happens in the two capture workflows (`fixtures = record`), then `vp run mobile:screenshot-fixtures-merge` folds the shard artifacts into one sanitized recording; `vp run mobile:screenshot-fixtures-publish` uploads it to the dev S3 bucket. Commit only `app-stores/screenshot-fixtures.json` — runbook in the doc above. **A recording replaces every climber but the recording account with a stable stand-in before writing** (names, handles, avatars, emails); `--no-pseudonymise` opts out and a set recorded with it must never be published. `vp run mobile:screenshot-fixtures-pseudonymise` applies the same rewrite to a set that already exists.
- Both screenshot workflows follow real uploaded main binaries and explicit dispatches. Exact build receipts and immutable tags bind the captured source independently of workflow tooling. A skipped native build creates no upload receipt; an unchanged sibling fingerprint still gets screenshots for its new version.
- The iOS workflow is **self-gating**. Automatic runs always probe; a `gate: probe` dispatch does the same. It captures ONE shard (en-US x iPhone 16 Pro Max) through the shared `.github/actions/ios-screenshot-shard` composite, compares it against the stored baseline with `vp run screenshot:compare` (`scripts/compare-screenshots.ts`; channel tolerance 8, max differing-pixel ratio 0.001, both overridable via `SCREENSHOT_CHANNEL_TOLERANCE` / `SCREENSHOT_MAX_DIFF_RATIO`), and fans out to the other 11 shards only when it changed — or when `scripts/screenshot-probe-scope.ts` (`vp run screenshot:probe-scope`) forces it anyway because a changed path falls in a locale/iPad scope the single probe shard can't see. On a dispatch, `gate: full` (the default) always captures everything, and a narrowed `locales`, the `onboarding` flow or `upload: true` force `full`. Only a run that captured the complete set uploads to App Store Connect or refreshes the baseline.
- The baseline is a rolling GitHub prerelease tagged `screenshots-baseline` — one zip per (store locale, device) plus `ios-manifest.json` — managed by `vp run screenshot:baseline` (`pack` / `publish` / `fetch`, `scripts/screenshot-baseline.ts`). Captured PNGs stay gitignored (#2905). `fetch` only reports found when the manifest is present and every shard verifies against it (both directions), so a partial or corrupted baseline falls back to a full capture instead of being trusted. An automatic run publishes it after a green full capture; a dispatch asks with `publish_baseline: true` (`gate: full`, or `gate: probe` when no baseline exists yet). `mobile-store-draft.yml` fetches the whole set and attaches it to the App Store version it just created. Full runbook: `docs/operations/mobile-store-release.md`.
- `.github/workflows/mobile-screenshots-ios.yml` caches the `.app` (`actions/cache`) keyed on **native inputs only**: `packages/mobile/app.config.ts`, `packages/mobile/react-native.config.js` (optional, when present), `plugins/**`, `modules/**`, `locales/**` (the iOS `InfoPlist.strings` sources), `targets/**` (the widget extension compiled into the `.app`), `package.json`, `patches/**`, the root `package.json` (which pins `@expo/cli`), and `pnpm-workspace.yaml` (native overrides and patch mappings), plus `runner.os`/`runner.arch`. JS/TS-only and web-only changes (including `pnpm-lock.yaml` churn) are a cache hit and skip the ~30-min native build; any native-input change busts the key and rebuilds. Bump the `-v1-` salt to force a rebuild. A native-dep change must invalidate the key — when adding native config, confirm it's covered by one of those globs.
- An automatic Android run captures, posts the Discord preview and uploads the artifact; committing the set back to `main` stays opt-in on a dispatch (`commit_to_main`), because the Android capture isn't byte-deterministic yet.
- CI captures replay the pinned S3 fixture snapshot by default (`fixtures = replay`); re-record with `fixtures = record`.
- `EXPO_PUBLIC_SCREENSHOT_NOW` freezes "now" in screenshot mode (`packages/mobile/src/lib/clock.ts`), so relative timestamps ("3h ago", day dividers, the activity heatmap window) render identically across repeated captures of the same seeded backend data. The orchestrator sets it whenever `--fixtures` is on, from the fixture set's `frozenNow` (the manifest's on a replay, minted to the second on a recording); a `--fixtures off` capture still runs on the live clock. The value is mid-day UTC (`…T12:00:00Z`) and the timezone is pinned to UTC on both platforms (`SIMCTL_CHILD_TZ` on iOS, `-timezone UTC` on the emulator), so local-date derivations land on the same calendar day everywhere. A replay capture fails if the app's boot log says `clock: live` or names a different instant.

### Android emulator screenshots (local, dev-client + Metro)

For quick ad-hoc shots of the live app on an Android emulator (the fast KVM path on Linux/Intel), `vp run mobile:android-shots` (`scripts/mobile-android-shots.ts`) boots an x86*64 emulator, installs a cached **dev-client** APK (`com.boardsesh.app.dev`, universal `arm64-v8a`+`x86_64`), starts Metro, and captures with `adb exec-out screencap`. Same `EXPO_PUBLIC_SCREENSHOT*_`env as iOS; the deep-link scheme is`com.boardsesh.app://`for both variants (only the package differs). The APK comes from the latest`rn-android-dev-_`release (or a local Gradle fallback). One-time setup:`vp run mobile:android-doctor`(bootstraps the SDK + JDK 21 under`~/.cache/boardsesh/`). Full guide: `docs/qa/android-emulator-screenshots.md`. CI's Play Store capture (`mobile-screenshots-android.yml`) now runs this same dev-client path (`vp run mobile:screenshots --platform android --dev-client`, latest `rn-android-dev-*` APK + Metro); the standalone-APK path (`vp run mobile:screenshots --platform android` without `--dev-client`) remains available for local checks against a store APK with bundled JS.

### Native release workflow

- **Every native release needs exploratory testing on the oldest supported OS for each shipping platform.** Check the candidate's iOS deployment target and Android minimum API level. Follow [Minimum OS exploratory testing](docs/operations/mobile-store-release.md#minimum-os-exploratory-testing) and record the build, device, OS, results and gaps before calling the release ready.
- **Keep native work and shared fixes on `main`.** Only on request, use [OTA maintenance](docs/operations/mobile-ota-maintenance.md) for each named store-approved `release/ios/X.Y.Z` or `release/android/X.Y.Z`. Use the main workflow to verify or create the branch. A release-specific JS fix may start there. Backport shared changes after they land on main.
- **Merging a maintenance PR releases its OTA.** “Backport” means open a draft, report shared build coverage and leave it open. Only an explicit “ship” request authorizes merging that target after review, `ci-status` and `release-ota-check` pass on this head. Verify the publication receipt before reporting success. If main shares the runtime, use normal main delivery.
- **A native change opens a new patch only after the current version is released.** Main Native Release compares the canonical iOS/Android fingerprint pair with the latest validated stamp. While main's version has no store release anchor yet (`release/<platform>-v<version>-*`), a native change adopts it: same marketing version, new build numbers, new tester builds. Once the stores accept that version and its anchor exists, the next native change creates one version-only bot commit that opens the next patch. Pending native merges share the latest snapshot; JS-only changes never bump. Retries reuse the stamp. An accidental bump is undone with Main Native Release's `restore-version` dispatch, never a hand-edited version. Full runbook: `docs/operations/mobile-store-release.md`.
- **TestFlight automatically reaches the external Discord Users group.** Exact receipts bind uploaded builds, source commits, baselines, and test notes. Confirm actual assignment and beta-review status; a green skipped build is not delivery. Recognized Apple processing/review delays retry hourly; identity, notes, authorization, and rejection errors require recovery.
- **Public submission is manual.** Agents use Mobile Store Submission only for its read-only plan, with the exact source SHA, version, iOS build, and Android versionCode, then hand off for the release owner's final click in App Store Connect. Never dispatch `action=submit` or enable `STORE_AUTO_SUBMIT`: the combined workflow submits the iOS app version. Keep that emergency read-only switch off. Merges and automatic drafts never submit the live app.
- **Keep older updates compatible.** Preserve fingerprint checks, backend deployment ordering, earlier fixes and immutable release anchors. Keep the backend compatible with installed apps. Never move or delete protected build/fingerprint/release tags.

### OTA preview distribution

Two preview paths, by audience:

- **Per-PR self-hosted branches (store / TestFlight binary).** Every PR with RN changes can publish its JS bundle to a `pr-<number>` branch on xprem. Any user on a compatible store/TestFlight build switches through xprem's official blue edge marker. Same-repo PRs auto-publish on every push; fork PRs require a `/ota-preview` comment from a maintainer with repository write access (or `workflow_dispatch`). Each new revision resets the mutable branch first, and a revision with no remaining mobile changes removes it. `EOO_TOKEN` is scoped to the `ota-preview` GitHub environment; fork authorization is enforced by a live repository-permission check. Branches are torn down on PR close via `scripts/ota-preview-cleanup.ts delete --branch pr-N` plus a daily sweep; the helper also removes same-named legacy channels during migration. S3 growth is backstopped by a bucket lifecycle rule scoped to `{appId}/pr-`. Workflow: `.github/workflows/mobile-ota-preview.yml` (sweep: `mobile-ota-preview-sweep.yml`). See `docs/operations/mobile-ota-updates.md`.
- **EAS dev-client preview build (native-change testing).** `vp run mobile:preview-build` produces an installable `.ipa`/`.apk` dev-client; JS updates ride the EAS free tier via `vp run mobile:publish` (defaults to the current git branch; point a channel with `vp dlx eas-cli@16 channel:edit preview-N --branch <branch>`). Use this when a change is **native** — a `pr-<number>` OTA can't reach the store binary across a fingerprint change. This path is no longer auto-published in CI; publish locally. `EXPO_TOKEN` required.

A new preview build is only needed when native deps change (new Expo plugin, new native module, SDK bump). JS/TS changes ride OTA.

### OTA production distribution (self-hosted expo-open-ota V3)

Production/TestFlight builds use our **self-hosted V3 control-plane** server at `updates.boardsesh.com` (`xprem:v3.2.6`, Postgres-backed), not EAS hosting — see `docs/operations/mobile-ota-updates.md`. The old V2 server at `ota.boardsesh.com` was **destroyed on 2026-08-25**; binaries from before the V3 cutover now run their embedded bundle until updated through the store. New/updated binaries bake literal `expo-channel-name: production`, `expo-app-id: 007e6fd7-…`, and empty `xprem-branch` request headers, and point `updates.url` at `updates.boardsesh.com` (`EXPO_UPDATES_URL`). Production OTAs **auto-publish on every push to `main`** via `.github/workflows/mobile-ota-production.yml` (manual: `vp run mobile:publish -- --channel production`; `eoas@3.2.6`, `EXPO_UPDATES_URL` + app-scoped `EOO_TOKEN`). The production channel↔branch mapping, Branch Surfing and branch protection are declared in `infra/ota/config.ts` and converged by `vp run ota:apply` (plan by default, `-- --apply` to write; it never deletes and never touches a `pr-<number>` branch; a push to `main` applies only new branches and protection, and a channel remap or surfing change waits for a manual `ota-apply.yml` dispatch). Per-PR previews use official Branch Surfing with a narrow `pr-*` pattern and no per-PR channel mapping. Branch Surfing has been on for the production channel since 2026-09-01. V3 also supports progressive rollouts. EAS preview builds keep the separate BranchSwitcher path. One-time infra: `vp run mobile:ota-setup`.

runtimeVersion uses the **`fingerprint`** policy (a hash of the native project), so a JS-only change keeps the same fingerprint and the OTA lands, while any native change yields a new fingerprint that old binaries won't pull (no `appVersion` footgun, no manual `version` bump for OTA compatibility). The fingerprint skips the marketing version and the build numbers (`sourceSkips` in `fingerprint.config.js`). **Fingerprint parity is the one rule:** the OTA publish must resolve `app.config.ts` to the same config the native build did, so `mobile-ota-production.yml` mirrors the native workflows' env (guarded by `scripts/mobile-ci-env-parity.test.ts`) and publishes per-platform (iOS without `GOOGLE_MAPS_API_KEY`, Android with it — the key perturbs both fingerprints). Resolve a fingerprint with `vp exec expo-updates runtimeversion:resolve --platform ios|android`.
