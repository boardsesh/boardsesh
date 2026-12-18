# App Store creative assets

The iPhone campaign carries the homepage showcase video's typography and board
imagery into nine screenshots, plus separate Header and Search Results stills.
Every app view comes from a real native capture. Compositing may frame, scale or
enlarge those captures; it must not invent controls, change a board's identity,
or use AI-generated screenshots. The Dynamic Island composition extracts the
actual native black silhouette, retaining its captured controls, text and thumbnail
while removing the surrounding SpringBoard wallpaper and decorative capture
border; it centers that silhouette on an opaque canvas.

## Capture prerequisite and campaign order

The first screenshot shows Kilter, the permitted spray wall in the center
foreground, and MoonBoard. The second gives the spray wall its own light
marketing background. The third, “More boards. Same app.” in English, shows
Woods/Decoy/Grasshopper and names compatibility with Touchstone and So iLL.
Live board presence comes fourth, showing who lit the climb and the wall’s
recent history. A project playlist, Profile, session workouts, Live Activity
and climb search complete the story. See the
[exact output filenames](../../app-stores/apple/app-store-metadata.md#screenshots).
Keep iPad's six-image kiosk-first story.

The default iOS `app-store` replay capture uses the nine-image campaign and the
separate `app-stores/apple/campaign-fixtures.json` reference. Android and the
navigation smoke keep `app-stores/screenshot-fixtures.json`. The campaign fixture
contains a shared crew session and seven selectors in this order: Kilter,
Tension, MoonBoard, Woods, Decoy, Grasshopper, spray. Preflight checks recorded
board types and refuses a missing or substituted board. The permitted spray
photo is bundled for offline replay; signed production URLs are never published.
See the [fixture workflow](../qa/mobile-screenshot-fixtures.md) for recording and
sanitizing a replacement.

```bash
vp run mobile:screenshots -- --platform ios --fixtures replay --theme dark --devices common --locales all
```

The common matrix contains iPhone 16 Pro Max, iPhone 16 Pro, iPhone Duo and both
landscape iPads across five app locales (`en-US`, `es`, `fr`, `de`, `it`). That
is 25 capture shards and 30 storefront sets because Spanish supplies two Apple
locales. Italian writes Apple's `it` folder. The default listing has 228 images.
Each standard iPhone uses 17 simulator captures plus a physical Live Activity
capture where available, framed into nine images. Duo contributes five inner
and three outer images. Each iPad contributes six images. Sources
remain under `app-stores/apple/raw-screenshots/`; composed sets are under
`app-stores/apple/screenshots/`, with presentation manifests and contact sheets.
The explicit `--flow app-store-campaign` alias selects the same iOS campaign.
Use `--locales en-US,es,fr,de,it,zh-CN` for all seven storefronts, including
`zh-Hans` (30 shards, 35 sets, 266 images). Italian and Simplified Chinese
use `07-session-detail.png`, framed from native `04-session-detail.png`, until
reviewed physical Live Activity captures exist in those languages.

The iOS listing selects native stories in
[`mobile-visual-stories.ts`](../../scripts/lib/mobile-visual-stories.ts).
The store flow files supply capture names. Changing the Profile and Logbook
stories does not require a new network replay archive.

| Device | Native source | Story | Listing image |
| --- | --- | --- | --- |
| Both iPads and closed iPhone Duo | `05-profile` | `profile-summary--established` | `05-profile.png` |
| Both standard iPhones | `09-profile` | `profile-summary--established` | `05-one-logbook.png` (stable upload name) |
| Both standard iPhones | `08-logbook` | `logbook-screen--cross-board` | Raw capture only |

On both standard iPhones, `03-your-crew.png` pairs the native header capsule
from `03-climbs.png` (`climbs--wall`) with the complete `16-wall-status.png`
sheet. Check the climb, grade and sender match. `04-on-the-wall.png` uses
`07-playlist-detail.png` to show saved projects.

The session workout frame uses the native workout builder and the `storeWorkout`
caption. Check the pyramid and 4×4 options on each size. The target grade
can sit below the fold on the smaller phone. For the closed Duo, the dedicated
`workout-generator--options` story scrolls the native form to keep both workout
choices above the floating Start button. Capture waits for the scroll to settle.

Explicit `--fixtures record` and `--fixtures off` retain the legacy diagnostic
flow. The iOS workflow refuses store upload or baseline publication from these
modes. Review complete replay captures before uploading them.

## Generate Header and Search Results stills

Header, Search Results, CPP and video campaigns retain the four campaign app
locales (`en-US`, `es`, `fr`, `de`); Italian is enabled for the default listing
and its screenshots. Record fresh native captures for each campaign locale.
Use the original PNG directory for the matching variant, device and locale:

```bash
vp run store:creatives -- --input <rawdevice> --output .boardsesh/app-store-creatives --device iphone-16-pro --locale en-US --variant default
vp run store:creatives -- --input app-stores/apple/cpp/kilter/raw-screenshots/en-US/iphone-16-pro --output .boardsesh/app-store-creatives --device iphone-16-pro --locale en-US --variant kilter
```

`--variant` accepts `default`, `kilter`, `tension`, `moonboard`, and `spray`;
omitting it selects `default`. The output is always
`<output>/<variant>/<app-locale>/`. Both iPhone 16 Pro and iPhone 16 Pro Max
native sources are supported. The default's Search Results still needs unframed
`00-board-view.png` (Kilter), `14-spray-board-view.png` (the permitted Home Spray
Wall), and `10-moonboard-board-view.png` (MoonBoard). Its Header also needs
`01-board-view-2.png` (Tension Board 2), `11-woods-board-view.png`,
`12-decoy-board-view.png` and `13-grasshopper-board-view.png`. Each CPP needs its own
`hero-1.png`, `hero-2.png`, and `hero-3.png`; the generator reads the existing
CPP opening recipe rather than substituting the default campaign trio.

The output contains opaque `header.png` at 3840 × 1646,
`search-results.png` at 3840 × 2560, and `creative-assets.json`. The manifest
records variant, locale, capture device, source hashes and byte counts, CPP
manifest hash, composition geometry, and output dimensions and hashes.
Retain it with review artifacts; it is not an image to upload to Apple.
These dimensions follow Apple's
[creative asset specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/creative-assets-specifications).

Header has no added text or wordmark. The background is `#110A20`, with a
`#7C3AED` glow at 50% / 45%; native panels retain the violet border and shadow.
The geometry is a slot table in `scripts/frame-screenshots.ts`, recorded in the
manifest's `header.slots`.

The default page fans seven lit walls so the Header doesn't repeat screenshot 1,
which sits right below it with the Kilter, spray and MoonBoard trio. Left to
right: Grasshopper (440 px wide, x=290, top y=220, 30% shade), Decoy (500 px,
x=770, y=160, 15% shade), MoonBoard (560 px, x=1320, y=100), Tension Board 2 in
front (640 px, x=1920, y=40), Kilter (560 px, x=2520, y=100), the Home Spray
Wall (500 px, x=3070, y=160, 15% shade) and Woods (440 px, x=3550, y=220, 30%
shade). The shades darken the outer phones; they never change what the app
shows. The iPhone crop keeps MoonBoard, Tension and Kilter.

CPP Headers keep a trio: the hero is 640 px wide, centered at x=1920 with top
y=40, and the rear phones are 560 px wide, centered at x=1320 and x=2520 with
top y=100. Kilter shows
Homewall 7x10, Original 12x12 in front, and Homewall 10x10. Tension and MoonBoard
use their own CPP hero trio. Spray keeps its own three native walls, places Liz's
Wall in front, and overlaps a framed `lizfinal.JPG` photograph dimmed with a 30%
black overlay. Only the spray CPP receives this extra photograph. Its original
hash, byte count, and consent reminder stay in the export manifest; preserve the
user-supplied campaign consent record with the reviewed assets.

The central core is x=1280–2560; the intended square crop is x=1097–2743.
The top y=0–250 and lower y=1150–1646 overlay regions are assumptions pending
App Store Connect Preview. Inspect every variant there before approval;
source dimensions and correct geometry alone do not establish overlay safety.
Search Results retains localized copy and the matching variant's original
three-board recipe. Both placements keep native app pixels unchanged.
The output directory must be separate from the inputs and outside default or
CPP screenshot upload trees.

## Localization and visual review

| Native app / caption locale | Apple locale     | Creative output directory              |
| --------------------------- | ---------------- | -------------------------------------- |
| `en-US`                     | `en-US`          | `.boardsesh/app-store-creatives/<variant>/en-US` |
| `es`                        | `es-ES`, `es-MX` | `.boardsesh/app-store-creatives/<variant>/es`    |
| `fr`                        | `fr-FR`          | `.boardsesh/app-store-creatives/<variant>/fr`    |
| `de`                        | `de-DE`          | `.boardsesh/app-store-creatives/<variant>/de`    |

Repeat capture and render for every variant with the matching `--locale` and
source directory. Translated Search Results captions must sit over UI captured in that language;
the CLI's locale selects copy and does not translate the source pixels. Follow
the [Spanish](../i18n/i18n-spanish-glossary.md), [French](../i18n/i18n-french-glossary.md) and
[German](../i18n/i18n-german-glossary.md) glossaries. Keep manufacturer names unchanged
and describe compatibility without implying endorsement.

1. Inspect contact sheets at phone size: readable headlines, distinct benefits and unobscured native board views.
2. Check full-resolution captures: loaded holds, the intended board, genuine queue and wall state.
3. Check translated UI and line breaks; verify that no text or focal board is clipped.
4. Inspect Header and Search Results in App Store Connect Preview for each locale and device.
5. Retain raw captures, source commit, build/fixture identity and manifests with the approved exports.

Use the target release's UI and preserve the spray photograph's consent record.
The Home Spray Wall and Black Pearl hold arrangement match the website video
references `marketing/showcase-video/reference/ios/spray.jpg` and
`marketing/showcase-video/reference/ios/boards-spray.jpg`; the fresh native
`14-spray-board-view.png` supplies the first portrait’s center panel, the second portrait’s spray shot
and the default variant’s placements. CPP placements use their separately recorded hero sources.
Existing showcase footage or website images are visual references, not proof
that a fresh release capture has passed review. Keep URLs, other marketplace
branding and donation messages out of the Apple compositions. Apple's
[asset guidance](https://developer.apple.com/app-store/asset-best-practices/)
explains the distinct screenshot and creative-placement requirements.

## Manual store review and release

Header and Search Results are organic App Store placements available on
iOS/iPadOS 27 and later. They are separate from screenshot slots; this export
does not establish eligibility for any paid placement.

1. Verify the target App Store version's current status; prior build or draft runs do not prove editability.
2. Upload the reviewed screenshot set with the existing screenshot lane, and listing text with the metadata lane.
3. Upload the two creative PNGs per locale to Asset Library and submit them for asset review.
4. Assign approved assets under the version's Header and Search Results tab; inspect Preview again.
5. Release the intended version, or explicitly publish approved creative replacements on the live version.

Asset Library accepts standalone asset submissions, and approved creative
replacements can update a live version without a new binary. Follow Apple's
[asset-management instructions](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-your-app-store-assets)
for the current submission and publishing controls. Neither `store:creatives`
nor the screenshot/metadata fastlane lanes publishes these placements.


## Localized search videos and Asset Library automation

Issue #6438 uses fresh iOS footage for every app locale (`en-US`, `es`, `fr`,
`de`) and every page variant (`default`, `kilter`, `tension`, `moonboard`,
`spray`). Spanish footage serves both `es-ES` and `es-MX`; no English footage is
substituted beneath translated captions. The search export is 1920 × 1280,
30 fps, H.264 High at level 5.0 or higher, with no audio. Every cut runs
15 seconds. The default cut is the board pile ("Your boards. One app."), the
crew queue, the spray wall and the logbook. It needs no physical-phone footage,
so it can render before a Live Activity take is reviewed. Frame zero carries the first caption
fully set. Other scenes reuse the hero's word reveals and upright 2D spring
motion: phones enter before the scene boundary, then move out at its end.
Captions are readable by frame 10, and board piles arrive with a short stagger.
The background stays dark. The final 15 frames use the hero's phone rise and
word reveal to land exactly on the opening frame.
Each crew beat fits the complete phone inside the stage's vertical safe area,
so the real peer-added queue row and avatar remain visible. Its source interval
still starts before the row arrives, after the phone has settled. Review that motion in the composed video;
valid native anchors alone do not establish that the composition shows them.

```sh
vp run video:record -- --kind kilter --locales all --app-path <Boardsesh.app>
vp run video:render -- --target store-search --variant kilter --locale all
```

Repeat for every variant. See [recording prerequisites](showcase-video.md).
Keep each native locale's frames, marks and anchors together. Archive only these
three directories for Linux rendering; exclude raw logs, Metro caches, private
credential files and simulator app copies. Native source/frame hashes and the
source commit are retained by `search-results.manifest.json`.

Apple's 2026-10-07 OpenAPI lists `APP_STORE_SEARCH_RESULTS_ASSET`; the upload lane
still requires the live `GET /v1/appAssetLibraryRefData` response to advertise it
before any write. It also checks the selected placement group and spec IDs.

```sh
ASC_CREATIVES_OUTPUT=/tmp/creative-refdata.json vp exec bundle exec fastlane ios creatives action:refdata
vp exec ruby fastlane/prepare_creative_manifest.rb --refdata /tmp/creative-refdata.json
```

Run fastlane from `fastlane/`; the manifest command runs from the repository root.
If Apple advertises multiple groups, select the exact IDs from the report with
`--header-group` and `--search-group`. The finalizer requires all four locale
exports for each selected variant; it hashes the real files and their provenance
reports. Empty asset arrays in `app-stores/apple/creative-assets.json` mean capture
and review are pending, never a successfully published placement.

Retain the files in the purpose-built R2 bucket `boardsesh-store-creatives`,
served at `https://store-creatives.boardsesh.com`. The committed manifest's
`storage` declares this bucket and base URL. Media, poster JPEGs and provenance
use complete SHA256 keys: `candidates/<sha256>.<ext>` during review and
`approved/<sha256>.<ext>` after promotion. Candidate objects expire after 30 days;
approved objects and `sources/live-activity/<sha256>.zip` are retained. Public
review URLs expose only reviewed store media, never credentials or recorder logs.

```sh
vp exec ruby fastlane/prepare_creative_manifest.rb --refdata /tmp/creative-refdata.json --placement search
vp exec tsx scripts/store-creatives-r2.ts upload-candidates --placement search
vp exec tsx scripts/store-creatives-r2.ts promote --placement search --dry-run
vp exec tsx scripts/store-creatives-r2.ts promote --placement search
vp exec tsx scripts/store-creatives-r2.ts fetch --placement search
```

`--placement search` preserves committed Header entries, so the video pipeline
does not regenerate the manually maintained PNGs. Set `CREATIVE_PLACEMENT=search`
for the downloader and `ios creatives` lane to upload/place just the selected
search videos; existing Header assignments stay untouched. The search finalizer
requires each locale's native source hashes. The upload command verifies local
hashes before writing and skips existing immutable objects. Promotion is a
server-side copy and reports an expired candidate clearly. Fetch downloads only
approved objects, verifies every SHA256 and removes the output tree on failure.
`fastlane/download_creative_assets.rb` uses the same approved HTTPS objects and
verification contract. The TS fetch output defaults to `.boardsesh/app-store-creatives`;
`--output` chooses another dedicated export tree.

The **App Store Creative Assets** workflow runs from `main` and uses the
Production environment. Its actions are `refdata`, `plan`, `upload`
and `place`, with `variant:all` or one page name. `upload` reserves, transfers and
commits assets without submitting review or requiring a version, CPP, or destination
localization. `place` attaches processed assets to an existing version or CPP
localization. Apple must move every selected asset beyond `UPLOAD_COMPLETE` and
`COMPLETE` to `PREPARE_FOR_SUBMISSION` or a later review state first. Until then,
the lane reports the pending state and makes no placement writes. Neither action creates a CPP, edits
screenshot slots, submits asset review, or publishes a version.

Merging a PR that changes `app-stores/apple/creative-assets.json` starts the
automatic video path at that exact merge commit. The manifest's `marketingVersion`
binds placement to the reviewed train: a later train is refused, including for
CPP-only retries. A CPP-only retry verifies that the matching iOS version exists,
then uses the CPP's own editable version (or approved version with `allow_live:true`).
The matching app version may be waiting for Apple review. Default/all placement
still requires that app version to be editable or live with explicit approval.
The automatic path ships only the variants whose search entries changed in
the push, comparing the manifest with the push's previous commit
(`store-creatives-r2.ts ready-search-variants --previous`). A variant left
unchanged, such as a page an earlier train shipped, is never promoted, uploaded
or placed again, so its entries cannot land on a later version. A changed
variant must have exactly one video with a poster in each of the four app
locales, or the run stops before promotion; one whose entries were removed is
skipped. When nothing changed (a header-only edit, say) the run says so and
stops before any R2 or ASC step. For the changed variants only, the path
promotes their immutable candidate objects to `approved/`, then downloads and
verifies every SHA256 before exposing ASC credentials to the upload lane. It
uploads those search videos, retries Apple's processing guard for up to 30 minutes
precondition, and places them on the editable version. If that merge run fails,
re-run it: a later manifest push compares against the failed merge, so it sees
those variants as unchanged and will not retry them. A missing manifest at the
previous commit stops the run rather than shipping every variant.

A manual dispatch with `variant:all` and `placement:search` skips variants that
have no search entries yet, the same way. With `placement:all`, or when a page
is named explicitly, a pending page still stops the run. Header PNGs
and their assignments stay on the manual path. A Production environment reviewer
gate, if configured, requires one approval before the job starts.

The workflow retains separate promotion, fetch, upload and placement reports.
Its summary counts unique videos for the shipped pages only (20 when every page ships), while the transfer reports count all
media/poster/provenance objects. Spanish storefront duplication counts as one
source video. Asset-review submission remains manual; inspect ASC Preview for
every locale after placement.

Automatic runs keep `allow_live:false` and `allow_replace:false`. For `variant:default`
or `variant:all`, a submitted train in `WAITING_FOR_REVIEW` or `IN_REVIEW` remains
blocked even with `allow_live:true`. Once the same reviewed `marketingVersion`
is live, dispatch `action:place`, `placement:search` with `allow_live:true` after
checking the destination. The override does not select a newer train. Replacing
existing owned assignments additionally requires `allow_replace:true`;
merging a video PR does not grant either override. A missing or expired candidate
stops before upload: regenerate the train's candidate PR. Apple-processing
guards retry automatically; other lane errors stop immediately for review.

Planning or placing on live versions requires `allow_live:true`; standalone
uploads do not. When no editable iOS version exists, the lane selects the latest
published version by Apple's `createdDate`, refusing missing dates or ties.
An identical placement is reused. Planning and placement read each destination
localization's placements, including assets outside this manifest, rather than
relying on each library asset's reverse placement listing.
Changing an owned placement requires explicit approval for its deletion and
recreation (`allow_replace:true`); foreign placements are refused. This guard
preserves the repository's no-deletion-without-approval rule.

Manual fallback: Asset Library → upload → the version's or CPP's **Header and
Search Results** tab → assign → Preview → submit for asset review. Inspect each
locale on iPhone portrait and iPad portrait and landscape before publishing.
The downloadable Apple Photoshop header template contains no numeric guides;
the proposed overlay zones remain assumptions until ASC Preview confirms them.

Roll out Kilter, spray, Tension, MoonBoard, then default, about 14 days apart.
Compare tap-through per ad group and conversion with untreated groups; roll back
a page if tap-through drops at least 10%. Confirm Apple Ads displays the intended
CPP creative before using paid tap-through as the metric; otherwise use organic
App Analytics per CPP. See [growth metrics](../analytics/growth-metrics.md).
