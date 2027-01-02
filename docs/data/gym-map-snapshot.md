# Gym map snapshot

`GET https://ws.boardsesh.com/gyms/map/v1.json` is one cached JSON file with
every pinned, public, listed gym and the boards a signed-out visitor may see
there. The gym finder on www and in the app downloads it once and draws pins,
list rows, filter counts and gym-name matches from it, so panning the map costs
no query.

The wire format is `GymSnapshotV1` in `packages/shared/gym-finder/src/snapshot-types.ts`.
Both clients import those types. This page covers how the backend fills them.

| Piece | File |
|---|---|
| Route | `packages/backend/src/handlers/gym-map-snapshot.ts` (wired through `handlers/public-data-routes.ts`) |
| Database read | `packages/backend/src/lib/gym-map-snapshot/query.ts` |
| Encoder (pure) | `packages/backend/src/lib/gym-map-snapshot/encode.ts` |
| Locality and country | `packages/backend/src/lib/gym-map-snapshot/address-parts.ts` |
| Anonymous board flags | `packages/backend/src/lib/gym-map-snapshot/anonymous-board-flags.ts` |
| Build and its TTL | `packages/backend/src/lib/gym-map-snapshot/cache.ts` |
| Memo, gzip, ETags (shared with [gym beacons](../product/gym-beacons.md)) | `packages/backend/src/lib/cached-json-file.ts` |
| CORS, rate limits, 304s (shared as well) | `packages/backend/src/handlers/public-json-file.ts` |
| Setup source rule | `packages/backend/src/lib/board-setup-source.ts` |
| Edge cache | the og rule in `infra/cloudflare/config.ts` |

## Which gyms

A gym is in the file when all of these hold:

- `is_public` and `is_listed` are true;
- `deleted_at` and `merged_into_gym_id` are null;
- it has a slug;
- it has a pin: latitude and longitude both set and in range (`gymLocationFilter`, the same filter www's directory uses).

Unlisted, private, deleted, merged and pinless gyms are left out. A gym can carry
an empty `boards` list when none of its boards is one a signed-out visitor is
offered.

## Which boards

The board query joins `user_boards` to the gyms above and applies
`gymBoardListingConditions()` with no viewer, the rule the gym directory uses
for a signed-out visitor: not deleted, public, not unlisted, no non-public
`resource_privacy` row, and the spray listing rule. The encoder then drops:

- spray walls (the finder does not list them);
- board types and setups a signed-out visitor is not offered (`isBoardConfigVisible` with the anonymous flags below);
- board types the catalogue does not know.

`boardTypes` lists the types left, in catalogue order. Each board's first tuple
entry indexes it.

### Anonymous flags

Board launch flags (today only Quantum's) are evaluated the way www evaluates
them for its gym directory: one PostHog `/flags` call for the fixed identity
`anonymous-web-visitor`, with a 1.5 s timeout. `FEATURE_FLAG_OVERRIDES` wins
when it names a flag. A variant counts as off.

If any flag was not decided (no PostHog key, a timeout, an error, a missing or
failed flag), the gated type is hidden and the snapshot is marked not
shareable. The route then answers `Cache-Control: no-store`, and this process
rebuilds after 60 seconds instead of 5 minutes, so a fallen-back answer is
never kept by Cloudflare or a browser.

## Fields

| Field | Rule |
|---|---|
| `slug`, `name` | As stored. |
| `lat`, `lng` | 5 dp. A listing a person made (owner not the system user), not run by the gym, and with no address that places it, is rounded to 2 dp (about 1 km) on the server before encoding, whatever its boards. An address places the gym only if, once whitespace and invisible format characters (`\p{Cf}`, such as zero-width spaces) are removed, it still holds a digit: a house number or a postcode. "Paris", "," or a lone zero-width space place nothing, so the pin would be the only locator. The listing may be someone's home, and making a board private or adding a second one must never sharpen the pin. A `RUN_BY_GYM` listing keeps its exact pin even without an address: a staff-run gym wants to be found. |
| `cc` | ISO 3166-1 alpha-2 from the address, or null. See below. |
| `locality` | At most 40 characters from the address, or null. See below. |
| `flags` | Bit set, see below. |
| `lg` | Optional. The gym's logo (`gyms.logo_url`), only when it is a file this backend serves: `/static/gym-logos/` followed by one file name, optionally `?v=…` (`gymLogoPath` in `packages/shared/gym-finder/src/gym-images.ts`). An external URL is left out, because shipping it would have every visitor's device fetch a third party's server. No logo, no key. See below. |
| `boards` | `[typeIndex, layoutId, sizeId, src, angleState, angle]` per board. |

### Flags

| Bit | Name | Set when |
|---|---|---|
| 1 | `RUN_BY_GYM` | The listing state is `RUN_BY_GYM`: the owner holds an approved claim or a staff hand-over. |
| 2 | `HOME_WALL` | Climber-listed (person owner, not run by the gym), no address that places it, and exactly one listed board. Every listed board counts, spray and gated types included, so the flag describes the place rather than this file's filters. A label only: the 2 dp rounding above does not depend on it. |
| 4 | `APPROXIMATE` | The pin is not exact, so clients hide directions and say the location is approximate. Set on every rounded (2 dp) listing, and on any other gym that shares its 4 dp cell (about 11 m) with another gym in the file: pins the sync dropped on a city centre or on each other. Rounded listings are left out of that cell count, so a flag on a precise neighbour cannot point at one. |
| 8 | `HAS_WEBSITE` | The gym has a non-empty website. |

### Logos

`lg` is the stored path, relative to the backend origin, never a full URL, so
the file names no deploy domain. Clients resolve it with `finderLogoUrl` from
`@boardsesh/gym-finder` (the same rule as `resolveGymLogoDisplayUrl`, which
www's gym page, kiosk and poster import from `@boardsesh/gym-finder/gym-images`)
and show the board-letters badge when there is no logo or it fails to load.
Map pins keep the letters.

- The decoder applies the same path rule again, so a bad `lg` reads as no logo and the gym stays.
- `mergeOwnGyms` takes `logoUrl` from the signed-in climber's `GET_MY_GYMS` read, which already selects it, so a logo you just uploaded or removed shows before the file catches up. An external logo is dropped there too.
- The upload names the file `<gym uuid>.<version uuid>.<ext>`, so a gym with a logo carries its uuid in `lg`. The public gym page already serves the same URL. Gyms without a logo carry no uuid.
- About 60 bytes gzipped per gym with a logo. The key is left out entirely without one.
- `lg` was added within v1: older bundles ignore unknown row keys.

### Locality and country

Synced gyms store `address1, city, country`; Kilter sends the country as a code
("AU"), the Aurora boards as a name ("Australia"). Climber addresses are free
text.

- **`locality`**: remove invisible format characters, split the address on commas, drop the first part of a multi-part address (it is the street line in every format we write), drop every part containing a digit (house and unit numbers, postcodes), and keep the last two parts left. Too long: the last part alone, cut to 40 characters. Nothing left: null. A two-part `city, country` therefore reads as just the country.
- **`cc`**: read from the last address part, with digits removed. A US state code (`CO 80301`) or US state name inside the US bounding box gives `US`; the same for Canadian provinces and Australian states. Otherwise a two-letter ISO code, an English country name (CLDR, through `Intl.DisplayNames`) or a common alias (`USA`, `UK`, `England`, `Deutschland`, …). Georgia inside the US box is the state. `CA` is also Canada's code, and the US box covers Toronto, Montreal and Vancouver, so the box does not decide it: `CA` is California only with a ZIP (`CA 94110`) in the same part or a `US` / `USA` / `United States` part, and Canada otherwise or whenever a Canadian postal code (`V6B 1A1`) appears. Deprecated and reserved codes (`UK`, `EU`, `YU`, `ZZ`, …) give null. No reverse geocoding: a gym without an address has `cc: null`. That is most synced MoonBoard listings, which store no address, and most rounded listings. A rounded listing whose address names a country ("Lyon, France") keeps that code. The bounding-box checks read the point the file ships, never the precise one. A client that groups by country needs a fallback for gyms without a code.

### Board entries and `src`

`src` says where a board's setup came from, so a client knows how far to trust
`layoutId`, `sizeId` and the angle. The same rule backs `UserBoard.setupSource`
in GraphQL.

| `src` | GraphQL | Rule, checked in this order |
|---|---|---|
| `k` | `KILTER_IMPORT` | A `kilter_wall_sources` row points at the board. |
| `m` | `MOONBOARD_SYNC` | A MoonBoard owned by the system user (the public-locations sync). |
| `o` | `OWNER` | A MoonBoard owned by a person. |
| `a` | `AURORA_CRAWL` | A listed `aurora_wall_sources` row of the same board type points at the board: the crawl read this exact wall. |
| `o` | `OWNER` | Owned by a person (not the system user). |
| `a` | `AURORA_CRAWL` | A system board of a crawled type (the Aurora boards but Kilter) at a gym whose `location_sync_gym_sources` row for that type has `walls_crawled_at` set, that no person has edited (`sync_frozen_at` is null), and whose setup matches none of the pin sync's guesses. |
| `d` | `DEFAULT` | Anything else: a synced board on a pin sync guess, or one a person corrected. |

- `layoutId` and `sizeId` are sent for `k`, `a` and `o` only; `d` and `m` send 0.
- `angleState` and `angle` are sent for `a` only: `FIXED` (2) when the crawl read a fixed wall, with its angle as whole degrees when that is 1–90 and not 40 (otherwise 0, which clients read as "fixed angle" with no number), and `ADJUSTABLE` (1) with angle 0 when it can tilt. Every other source sends `UNKNOWN` (0) and 0.
- Why not 40: Aurora often reports 0 or nothing for a fixed wall, and the crawl then stores 40 (`DEFAULT_ANGLE` in `@boardsesh/location-sync`) without recording that it did. A number is published only when it was measured, so a real fixed 40° wall shows no number until the crawl keeps the angle it read (#8970).
- A `d` or `m` entry carries nothing but its type, so repeats of an identical one at the same gym collapse into one entry. Confirmed boards stay one entry each.

Why the second `a` row compares against the guess: the crawl writes
`aurora_wall_sources` only for listed walls with a serial number, but it
publishes the real setup of walls without one too. A crawl stamp on the gym is
not enough on its own, because a crawl that found no listed wall still stamps
the gym and leaves the guessed board in place. A synced board whose setup is no
longer the guess was changed by the crawl, so it reads `a`.

Two other writers change a synced board's setup and keep the system user as
owner: an accepted "Set up wrong" suggestion and a staff or admin `updateBoard`.
Both set `sync_frozen_at`, and the syncs never write a frozen row again, so a
frozen board reads `a` only through a listed wall row, and `d` otherwise.

The guesses are today's `resolveDefaultAuroraLocationConfig` and every earlier
guess kept in `KNOWN_PIN_SYNC_GUESSES` (`board-setup-source.ts`). Tension's
guess is a literal; Decoy, Grasshopper, So iLL and Touchstone take theirs from
the generated catalogue (first layout, its default size, all its sets). A board
keeps the guess it was written with, so a regenerated catalogue must not turn
it into `a`. A test fails when the live guess is missing from the table: add
the new guess and keep the old one.

"Setup" here is layout, size, set ids (order ignored), angle and whether the
angle is adjustable. The exact rule: the fallback reads `a` for an unfrozen
system board whose gym was crawled for its type and whose setup is none of the
guesses. That is right as long as the crawl is the only writer that leaves an
unfrozen system board on a setup other than a guess. It understates in two
cases, both read `d`:

- A crawled wall whose real setup equals a guess (for Tension: layout 10, size
  6, sets 12 and 13, adjustable, 40°), until the crawl records per-board
  provenance.
- A crawled board a person corrected afterwards.

Known gaps:

- The two understatements above.
- A crawled fixed wall at exactly 40° is published with no number (#8970).
- Quantum synced boards have no provenance table yet and read as `d`.

## What it never holds

No uuids (beyond the file name in a logo path, above), owner ids or names,
member, follower or user counts, ticks or other activity, street addresses,
board serials, set ids or external logo URLs. This file never carries
the pin of a climber listing without a placeable address at more than 2 dp.

## Caching

- **Process**: one build per 5 minutes per backend instance, shared by concurrent requests (`singleFlight`). A failed build is not kept; the request gets 503 with `Retry-After: 30` and `no-store`.
- **ETag**: weak, a SHA-256 of the content without `generatedAt`, with a `-gz` suffix for the gzipped body. Every replica and every restart names unchanged content the same way, so revalidation answers 304 across deploys; the bytes differ only in `generatedAt`, which is why the tag is weak. A rebuild with unchanged content also keeps the process's old bytes and `generatedAt`. `If-None-Match` uses the weak comparison.
- **Response**: `Cache-Control: public, max-age=300, s-maxage=900, stale-while-revalidate=3600`, `Vary: Accept-Encoding`, gzip when the client accepts it (the backend has no compression middleware, so the handler compresses once per build). `Access-Control-Allow-Origin: *` and never credentials.
- **Edge**: the og cache rule's expression also matches `/gyms/map/` on the ws host and honours the origin's headers. It shares the og rule's slot because the Free plan's ten cache rules are taken. CI applies it with `vp run cf:apply -- --apply` when the merge to main touches `infra/cloudflare/`.
- **Rate limit**: 120 requests a minute per client (`getTrustedClientIp`, which only believes `cf-connecting-ip` from a verified edge) and 600 per socket peer, the same as the board-geometry route.

## Invalidation

TTL only. Nothing purges the file when a gym or board changes. Under steady
traffic an edit reaches a viewer within about 25 minutes: up to 5 in the
process memo, 15 at the edge (`s-maxage`) and 5 in the browser (`max-age`).
`stale-while-revalidate` adds one more stale answer: the first request after a
copy expires still gets the old file while Cloudflare or the browser refetches
it, so a viewer who comes back after a quiet hour sees the old file once.

## Size

The size test encodes a 3,500-gym synthetic fixture built to compress no better
than real names, slugs and pins, one gym in fifty with a logo path, and fails
above 150 KB gzipped
(`packages/backend/src/__tests__/gym-map-snapshot-size.test.ts`). It prints the
measured raw and gzip sizes.

## Where the clients show it

On www, `/gyms` and its facet routes always render the map, except claim mode
(`?claim=1`), which keeps the list: its search card and per-gym Claim buttons
are the claim flow.

In the app, the full-screen map (`app/gym-map/`) is iOS only for now
(`packages/mobile/src/lib/gym-map/use-full-screen-gym-map.ts`): Android's map
markers in expo-maps take neither a colour nor a hue, so every pin would be
default red. On iOS, Find a gym near you (on the find-climbers screen) and My gyms open `/gym-map` directly,
and `/gyms` links redirect there. Android and Expo web keep the old finder
(`app/gyms/index.tsx`), and a `/gym-map` link there redirects to it. A backend
without the snapshot file (404) falls back to the `searchGyms` query for the
area on screen.
