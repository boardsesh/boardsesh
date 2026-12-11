# Seed Contract for e2e tests

This file documents the database state every Playwright spec assumes. It is the
single source of truth for what the seeded `boardsesh-dev-db` Docker image must
provide. **Anything not listed here is fair game to break** — if a spec
implicitly depends on data outside this contract, the spec needs to either pin
the data explicitly or move the requirement into this contract.

`global-setup.ts` validates the high-level contract entries before any worker
starts and fails fast with a precise error message if a check trips.

## Test user

- **Email:** `test@boardsesh.com` (override with `TEST_USER_EMAIL`)
- **Password:** `test` (override with `TEST_USER_PASSWORD`)
- Must exist as an active, non-deleted user.
- Login via `/auth/login` must succeed and redirect to `/`.

## Default test board

The board most specs land on:

- URL: `/kilter/original/12x12-square/screw_bolt/40/list`
- Must render at least one climb row within 30 s of a cold load. Since W-15
  (#4369) that URL is a server-rendered front door, and `static-climb-row.tsx`'s
  `[data-testid="climb-thumbnail"]` is the only row marker it emits — the
  classic list's `#onboarding-climb-card` and `[data-testid="climb-card"]` are
  gone from this route. `global-setup.ts` and `helpers/waits.ts` both accept all
  three; the seeded data requirement is unchanged (≥1 listed climb with stats at
  40°).
- No onboarding-tagged rows are required any more. The queue-population flows
  that needed `#onboarding-climb-card` / `#onboarding-climb-card-2` are gone with
  the interactive list: `queue-persistence.spec.ts`,
  `play-view-swipe-close.spec.ts` and `bottom-tab-bar.spec.ts` are all deleted.

## Per-spec assumptions

| Spec                                                            | Additional data needed                                                                                                                                                                                                                                                                                                  | Status |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `help-screenshots.spec.ts` (unauthenticated)                    | None — the whole describe is skipped pending W-16, which owns the `/help` rewrite and its replacement screenshots.                                                                                                                                                                                                      | ⏸️     |
| `help-screenshots.spec.ts` (authenticated)                      | Test user contract. Still live, and now route-independent: W-17 (#4433) removed the board header, so the `personal progress filters` shot is gone and W-16 re-homes the drawer shots. The `party mode active session` test runs off the dummy sesh mount, not a real session.                                           | ✅     |
| `help-screenshots/gym-admin.spec.ts` (`vp run help:gym-shots`, local only) | Test user contract, plus at least one non-spray board the test user owns that is on no gym. The spec creates its own fixture gym and kiosk through GraphQL, and inserts an unclaimed gym and lit climbs straight into the dev database and Redis. See docs/operations/docs-site.md. | ✅ |
| `layout-screenshots.spec.ts`                                    | One climb row (`[data-testid="climb-thumbnail"]`) on every supported Kilter/Tension layout URL, whose anchor resolves to that climb's front door — the spec follows it and shoots the board art there.                                                                                                                  | ✅     |
| `board-route-teardown.spec.ts`                                  | Default test board contract (above), plus `/playlists` reachable. The deleted-path redirects are config rules, so they need no seeded board on the `/b` tree; the WebSocket checks need a real climb row to follow into a climb front door.                                                                             | ✅     |
| `public-page-overflow.spec.ts`                                 | Default test board contract, with the first linked climb carrying a nonempty setter username whose public profile resolves. At least one public playlist must be linked from `/playlists`. The accessibility journey discovers these links at runtime; no climb UUID or setter name is pinned. | ✅     |
| `i18n-locale-routing.spec.ts`, `i18n-locale-navigation.spec.ts` | English and Spanish locale catalogs present (covered by the in-repo `packages/shared/i18n/locales/` checked into git).                                                                                                                                                                                                  | ✅     |
| `expo-web/smoke.spec.ts`                                        | Test user contract, plus at least one board under "Your boards" in the board sheet whose climb list is not empty. The swipe-driving test needs a Kilter board named `Dyno Den` with LEDs and three listed, single-frame climbs with distinct LED packets in its first search page. The canonical-URL tests additionally need a board named "Dyno Den" and ≥1 listed, non-draft Kilter layout-1 climb with stats at 40° that fits size 10 and sets 1,20 — looked up at run time (lowest uuid wins), so no uuid is pinned. | ✅     |

## Production streaming guard fixture

`climb-streaming.spec.ts` runs only through the isolated production public-page
harness. The current pinned image did not contain the previously assumed public
Kilter 12x12 named board; that first comparison failed before recording samples.
The harness now inserts its own `ci-climb-streaming-8335` public, listed, nongym
Kilter board (layout 1, size 10, sets 1,20, angle 40), owned by the existing
`test@boardsesh.com` user. The same row serves baseline and candidate. It never
updates or deletes an existing row: a conflicting fixture fails explicitly.

The insertion requires `--ensure-isolated-fixture`, CI, an explicit fixture gate,
and the database container ID supplied by the harness that started it. The helper
verifies Docker reports that exact running digest-pinned dev image bound to the
same loopback port as DATABASE_URL. Other database URLs must be unset or match.
The exporter remains read-only without the flag. No seed image rebuild or
production data change is needed. The tuple route and climb rows still use the
default seeded board contract above. A successful rerun is required before the
new fixture path or the performance comparison can be called verified.

## Updating the contract

When adding a new spec:

1. List the data it depends on in this file.
2. If the dependency is novel (a specific climb UUID, a specific user state),
   add a deterministic insertion to the seed script (path TBC, currently
   `packages/db/scripts/`) and bump the dev-DB Docker image version.
3. If the contract entry is broad enough that `global-setup.ts` could verify
   it cheaply, add the check there too.

Changes to `packages/db/docker/`, `packages/db/scripts/`, `packages/db/src/schema/`,
`packages/db/drizzle/` or `packages/db/package.json` are _validated_ on every PR
by `.github/workflows/dev-db-docker.yml`, but the published image is **not**
rebuilt automatically: that takes a manual dispatch of
`.github/workflows/postgres-image-publisher.yml` with the exact `main` SHA, plus
an environment approval, and then bumping the pinned digest where it is
referenced (`docker-compose.yml`, `ci.yml`, `e2e-tests.yml`,
`db-migration-renumber.yml`, `docs/operations/postgres-image-digests.json`).
