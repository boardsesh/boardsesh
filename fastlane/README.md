# fastlane

Store-automation lanes for the React Native app (`packages/mobile`). Both
platforms have native tester-upload, screenshot, listing-text (metadata), and
build-number lanes; Android also has listing-image and release-lifecycle audit lanes. The dedicated iOS CPP lane can submit custom
product pages for review. The listing lanes do not submit for review or upload binaries.

```bash
# screenshots (PNGs from app-stores/apple/screenshots/<locale>/<device>/ and app-stores/google/screenshots/<device>/)
cd fastlane && bundle exec fastlane ios screenshots
cd fastlane && bundle exec fastlane android screenshots

# listing text (from fastlane/metadata/)
cd fastlane && bundle exec fastlane ios metadata
cd fastlane && bundle exec fastlane android metadata

# Play listing images — high-res icon / feature graphic (from fastlane/metadata/android/en-US/images/)
cd fastlane && bundle exec fastlane android images

# next build number / versionCode (prints to stdout; used by the build workflows)
cd fastlane && bundle exec fastlane ios next_build_number
cd fastlane && bundle exec fastlane android next_version_code
```

## Pending release — 3.0.0

3.0.0 replaces the unreleased 2.9.2. Its store copy leads with beta videos:
import a whole session, let Boardsesh suggest the climb for each video, trim,
crop and post on a log, then watch full screen, like, comment and
[compare two tries](../docs/product/compare-tries.md). It also announces
[Climb later](../docs/product/climb-later.md) and one star rating and grade per
climb and angle. That change went out with 2.9.1 and is announced here on purpose.
The seven Apple locales carry the full notes. The six Play locales carry the
same five highlights inside the 500-character cap.

1. Move `CLIMB_LATER_INTRO_ACCOUNTS_BEFORE` to the release day.
2. After step 1 is merged, verify both selected binaries report **3.0.0** from
   `packages/mobile/app.config.ts`. Record each build number or versionCode,
   immutable build tag and source SHA from the upload receipt.
3. Check the editable Apple version before refreshing its text. Run
   `bundle exec fastlane ios metadata expected_version:3.0.0` from `fastlane/`
   if needed and check for a skipped upload. Play reads the localized changelogs
   during `android upload_beta`. The `android metadata` lane only edits listing text.
4. Verify the [screenshots](#screenshots--ios-screenshots-android-screenshots)
   and review [local custom product page videos](#local-custom-product-page-videos)
   separately. Follow the [store release runbook](../docs/operations/mobile-store-release.md)
   for the final audit. The release owner submits the iOS version in App Store Connect.
5. Last, once both stores have 3.0.0: merge the PR that opens videos to everyone,
   by the [launch-day order](../docs/operations/hosted-beta.md#launch-day). The
   notes promise watching and posting to everyone, and until that merge the server
   lets in tester accounts only.

## Archived release preparation — 2.8.3

The build and upload instructions below record the 2.8.3 preparation.
Use the 3.0.0 section above for the current release.

The patch target was **2.8.3**. `packages/mobile/app.config.ts` supplies the marketing
version for both stores; each selected binary must report 2.8.3. The stores
accepted 2.8.2, recorded by `release/ios-v2.8.2-1f21bcc3e573` (source
`9017dfe212da2a72eb56fb7b134179b5bf11aff7`) and
`release/android-v2.8.2-0d9a6e9eee6c` (source
`50ff078224364f26893fa7a71a7ede26e80550ac`).

The patch copy was checked against `main` at
`aa3869be647586642f8588d8a4deac2c128a16ab` on 7 December 2026. Its headline is
playlist discovery, epic [#8387](https://github.com/boardsesh/boardsesh/issues/8387):

| Climber-visible change | Platforms | Merged evidence |
| --- | --- | --- |
| Discover shows playlists for your board, widens to all boards, and puts your playlists and a Boardsesh pick up top | iOS, Android | [#8392](https://github.com/boardsesh/boardsesh/pull/8392), [#8393](https://github.com/boardsesh/boardsesh/pull/8393), [#8395](https://github.com/boardsesh/boardsesh/pull/8395), [#8403](https://github.com/boardsesh/boardsesh/pull/8403) |
| Search playlists and climbers on every board | iOS, Android | [#8398](https://github.com/boardsesh/boardsesh/pull/8398), [#8401](https://github.com/boardsesh/boardsesh/pull/8401), [#8402](https://github.com/boardsesh/boardsesh/pull/8402) |
| Save other climbers' playlists and see who made them | iOS, Android | [#8391](https://github.com/boardsesh/boardsesh/pull/8391), [#8394](https://github.com/boardsesh/boardsesh/pull/8394) |
| Share any playlist with a message that says what's in it; new playlists start public | iOS, Android | [#8397](https://github.com/boardsesh/boardsesh/pull/8397), [#8390](https://github.com/boardsesh/boardsesh/pull/8390) |
| Boardsesh-made playlists for MoonBoard and more boards | iOS, Android | [#8396](https://github.com/boardsesh/boardsesh/pull/8396) |
| Shared playlist links open in the app | Android | [#8389](https://github.com/boardsesh/boardsesh/pull/8389) |

Apple notes are in all seven `metadata/<locale>/release_notes.txt` files. Play
notes are in all six `metadata/android/<locale>/changelogs/default.txt` files;
only they mention playlist links opening in the app. The Spraywall LED strip
editor ([#7780](https://github.com/boardsesh/boardsesh/pull/7780)) and the iOS
WLED hotspot fix ([#8329](https://github.com/boardsesh/boardsesh/pull/8329)) ship
in 2.8.3 but stay out of the notes, which keep to five playlist bullets.

**Check which binary carries the playlist work.** iOS 2.8.3 build 3 and Android
versionCode 2002019 were uploaded from `9810081e9e81bb4a803e1e4c3e022b3f8ab75162`.
That source has #8389, #8390, #8391, #8393, #8396 and #8404, but not #8394,
#8395, #8397, #8398, #8401, #8402 or #8403. Those JavaScript changes reach a
2.8.3 binary by OTA after launch. For an embedded bundle that matches every
note, dispatch the native workflows from `main` with `force_native=true` and
`source_sha` blank after these notes merge. Android reads each locale's
changelog when uploading the AAB; `android metadata` does not update a release's
What's New.

1. Merge these notes, then confirm successful 2.8.3 uploads, exact build tags and
   source SHAs.
2. Refresh Apple screenshots with `mobile-screenshots-ios.yml` on `main`, using
   `flow=app-store`, `gate=full`, `devices=common`, `fixtures=replay` and
   `upload=true`. Inspect the upload result and contact sheets. The default
   locale set excludes Chinese; use a separate `locales=zh-CN` upload when
   refreshing that language.
3. Upload Apple notes only to the editable 2.8.3 version with the guarded lane
   below. Read its result: no editable version means the lane skips.
4. Audit the exact builds, localized notes and screenshots before public review.
   Follow the [store release runbook](../docs/operations/mobile-store-release.md)
   for Android production and the release owner's final App Store Connect click.

```bash
vp test run --project scripts scripts/store-metadata-limits.test.ts --reporter=agent
cd fastlane
bundle exec fastlane ios metadata expected_version:2.8.3
```

Apple permits 4,000 characters per release note; Play permits 500. Merging notes,
uploading screenshots and preparing drafts do not prove the app is submitted.
Record actual build identities and store readiness separately from this copy.

## Archived release preparation — 2.8.2

The following records the 2.8.2 preparation. Its version-specific build and upload
instructions are historical. Use the 3.0.0 section above for the current release.

The next patch is **2.8.2**. `packages/mobile/app.config.ts` supplies the marketing
version for both stores; each selected binary must report 2.8.2. Apple already
released 2.8.1 build 2, so that upload train is closed. Its accepted source is
`27ce261c370c2c66c0c64103f16aeb22cd6deae1`, recorded by
`release/ios-v2.8.1-137b88c15bce`.

The patch copy was checked against `main` at
`9017dfe212da2a72eb56fb7b134179b5bf11aff7` on 5 December 2026:

| Climber-visible change | Platforms | Merged evidence |
| --- | --- | --- |
| Nearby boards and gyms work with approximate foreground location | iOS, Android | [#8205](https://github.com/boardsesh/boardsesh/pull/8205) |
| The WLED setup beta sizes the selected LED output to the Spraywall's wiring | iOS, Android | [#8288](https://github.com/boardsesh/boardsesh/pull/8288), [#8315](https://github.com/boardsesh/boardsesh/pull/8315) |
| Fix for launching Boardsesh on a folded iPhone Duo | iOS | [#8332](https://github.com/boardsesh/boardsesh/pull/8332) |

Apple notes are in all seven `metadata/<locale>/release_notes.txt` files. Play
notes are in all six `metadata/android/<locale>/changelogs/default.txt` files;
they omit the iPhone-only fix. The existing offline icon fix remains in the app.
MoonBoard's new one-time import is gated by `moonboard-logbook-import` and the
backend's `importOpen` response, so these notes do not promise it is available.
See the [MoonBoard import contract](../docs/backend/moonboard-migration.md).

**Select fresh binaries containing these fixes.** The earlier iOS 2.8.2 build 1
was uploaded from `2f9a74415fe46352f9c30b63e28495729c73f38d`, before #8332 merged.
It cannot substantiate the Duo fix in these notes. A version-only commit does not
start new native builds. For an intentional rebuild, dispatch the native
workflows from `main` with `force_native=true` and `source_sha` blank after these
notes merge. Android reads each locale's changelog when uploading the AAB;
`android metadata` does not update a release's What's New.

1. Merge these notes, then confirm successful 2.8.2 uploads, exact build tags and
   source SHAs. iOS signing must include Hotspot Configuration for WLED setup;
   the [release runbook](../docs/operations/mobile-store-release.md#embedded-icon-font-patch)
   records the earlier provisioning-profile failure.
2. Refresh Apple screenshots with `mobile-screenshots-ios.yml` on `main`, using
   `flow=app-store`, `gate=full`, `devices=common`, `fixtures=replay` and
   `upload=true`. Inspect the upload result and contact sheets. The default
   locale set excludes Chinese; use a separate `locales=zh-CN` upload when
   refreshing that language.
3. Upload Apple notes only to the editable 2.8.2 version with the guarded lane
   below. Read its result: no editable version means the lane skips.
4. Audit the exact builds, localized notes and screenshots before public review.
   Follow the [store release runbook](../docs/operations/mobile-store-release.md)
   for Android production and the release owner's final App Store Connect click.

```bash
vp test run --project scripts scripts/store-metadata-limits.test.ts --reporter=agent
cd fastlane
bundle exec fastlane ios metadata expected_version:2.8.2
```

Apple permits 4,000 characters per release note; Play permits 500. Merging notes,
uploading screenshots and preparing drafts do not prove the app is submitted.
Record actual build identities and store readiness separately from this copy.

## Archived release preparation — 2.8.0

The following records the 2.8.0 preparation. Its version-specific build and upload
instructions are historical. Use the 3.0.0 section above for the current release.

The next feature release is **2.8.0**, replacing the unreleased 2.7.1 target.
`packages/mobile/app.config.ts` is the marketing-version source for both stores;
build numbers and Android versionCodes still come from the store queries below.
Do not reuse a 2.7.1 binary for this release: the uploaded binary must report 2.8.0.

The copy was reviewed against `main` at `2181f715fd` on 19 November 2026,
using the last store-accepted native releases rather than the newer 2.7.1 tester
builds. The platform baselines differ:

| Platform | Accepted release tag | Source commit | Build |
| --- | --- | --- | --- |
| iOS | `release/ios-v2.7.0-e171c5f7e69a` | `7b8b3ffef6` | 13 |
| Android | `release/android-v2.7.0-1e5c2708a946` | `38aa9d1897` | 2001566 |

Apple notes live in all seven `metadata/<locale>/release_notes.txt` files. Play
notes live in all six `metadata/android/<locale>/changelogs/default.txt` files.
Simplified Chinese uses `zh-Hans` on Apple and `zh-CN` on Play, with complete
listing text and a language announcement in the localized 2.8.0 notes. Chinese
screenshots remain separate from the default upload matrix.
Descriptions, Apple promotional text and Play short descriptions are refreshed
in the same locales. Descriptions lead with cross-board climbing, shared sessions
and training, with one compatibility list. Play notes lead with climber benefits. Names, subtitles, search keywords and URLs retain their
existing positioning.

| User-visible change | Merged evidence |
| --- | --- |
| WLED Spraywall setup, optional Bluetooth installation beta, brightness and Wi-Fi auto-off | #7341, #7377, #7468, #7472, #7454 |
| Home: weekly climbing, climbs at your level, projects and last workout | #7714, #7754, #7759 |
| Timed workouts for everyone, repeated pyramid descent, timer preferences | #7818, #7822, #7812 |
| Nearby boards, gym walls, My climbs and Kilter Verified filtering | #7576, #7580, #7643, #7658, #7602, #7388 |
| Shared link previews and playlist sharing | #7344, #7372, #7380, #7383, #7389, #7410, #7417 |
| Refreshed layouts, text sizing and accessible climb transitions | #7603, #7622, #7635, #7711, #7720, #7726, #7833 |
| Simpler Android interface, compact navigation, filter sheets and lock-screen controls | #7325, #7326, #7328, #7330, #7333, #7318, #7352 |
| GPU-accelerated board rendering on supported boards and devices | #7542, #7556, #7566, #7568, #7644 |
| Permissioned logbook access, workout handoff from training apps and developer documentation | #7406, #7697, #7776, #7823 |

Keep these limits when revising the copy: WLED auto-off is Wi-Fi-only; Bluetooth
firmware installation is an opt-in beta for matching controllers. Home sections
remain customizable. GPU rendering is capability- and rollout-gated, so the
listing describes supported boards and devices rather than promising every layout.
The 2.8.0 integration copy includes opening workouts from compatible training
apps and permissioned logbook access, as confirmed by the release owner on
19 November 2026. Developer details link to https://www.boardsesh.com/developers/.
No named third-party app or universal compatibility is promised. These metadata
changes do not change deployment settings.

**Native build requirement:** #7352 is already merged on `main`. Its Android
lock-screen card uses a climb-coloured background, bulb and Next in the collapsed
card, and a timed-drive ring. This feature is Android-only and requires a fresh
native build. Select 2.8.0 binaries that include the reviewed changes above;
rebasing this PR does not itself build or publish them.

1. Merge the version and notes before selecting the final native builds.
   Check the Main Native Release result for a validated 2.8.0 stamp. A version-only
   change does not change the fingerprint; if no changed native snapshot is
   waiting, it alone does not start new binaries. The next native change adopts
   the raised version. For an immediate version-only rebuild, dispatch the native
   workflows from `main` with `force_native=true` and leave `source_sha` blank.
2. Confirm the exact 2.8.0 uploads and build tags before preparing store drafts.
   If an older iOS version is still open, `ios draft_submission` defers rather
   than renaming it. Inspect its state in App Store Connect and resolve the old
   draft before rerunning Mobile Store Draft Submission; never attach a 2.7.1
   build to the 2.8.0 version.
3. Once the editable iOS version is 2.8.0, push the localized notes with the
   guarded command below. This lane skips when there is no editable version and
   refuses a different editable version. Read its result to confirm an upload.
4. Audit the selected binary, localized notes and screenshots before the separate
   manual public submission. Play notes travel with `android upload_beta`;
   `android metadata` only changes listing text.

```bash
cd fastlane
bundle exec fastlane ios metadata expected_version:2.8.0
cd ..
```

Apple allows 4,000 characters per release note; Play allows 500. Validate every
locale before uploading:

```bash
vp test run --project scripts scripts/store-metadata-limits.test.ts --reporter=agent
```

The automatic Mobile Store Metadata workflow writes the currently editable iOS
version. Check its target after merging these notes, especially while an older
draft remains open. The guarded command above and the 2.8.0 draft's metadata
follow-up ensure the final notes belong to the intended release.
See the [store release runbook](../docs/operations/mobile-store-release.md) for exact-build
selection, draft recovery, audits and manual submission.

## Native tester updates — `android upload_beta`, `ios testflight`

Pushes to `main` and `release/next` automatically build a replacement when the
native fingerprint changes. Android uploads the same AAB to **internal and open
testing (`beta`)** in one edit. Both releases use `completed`, making the build
available to 100% of eligible testers after Google permits publication. iOS
exports the signed archive and uploads to TestFlight using the workflow's
existing export options. Store review and processing still determine when a
tester can install either build.

JavaScript-only changes continue through the separate OTA workflows. A binary
can only receive OTA bundles matching its runtime fingerprint; choosing staging
cannot make an older native binary load an incompatible bundle. See the
[OTA runbook](../docs/operations/mobile-ota-updates.md).

The native workflows call these lanes after building and checking the artifacts:

```bash
cd fastlane
bundle exec fastlane android upload_beta
bundle exec fastlane ios testflight
```

| Android input | Meaning |
| --- | --- |
| `ANDROID_AAB_PATH` | One built AAB path, or glob matching exactly one AAB |
| `ANDROID_VERSION_CODE` | Exact expected uploaded versionCode |
| `BOARDSESH_MOBILE_VERSION` | Semver release label from the build pipeline |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Existing Play service-account JSON |
| `REPLACE_BETA_REVIEW_VERSION_CODE` | Optional exact older beta build whose pending review may be replaced |

Android options `aab:`, `version_code:`, and `version:` override those inputs.
`metadata_path:` defaults to committed `fastlane/metadata/android`; every
locale's `changelogs/default.txt` supplies the same notes to both tester tracks.
Notes must contain 1–500 characters. `output:` optionally saves a JSON commit
receipt. Relative AAB and metadata paths resolve from the repository root.
The lane checks Play's existing versionCodes before uploading, verifies the
uploaded versionCode, validates both track assignments, and commits once.
The release label is supplied by the build pipeline; the lane does not separately
extract the embedded AAB versionName.

By default, the pinned Google API client commits with
`changes_not_sent_for_review: false` and
`changes_in_review_behavior: "ERROR_IF_IN_REVIEW"`. Existing review conflicts
fail the upload. An explicit `replace_beta_review_version_code:` option (or its
environment input) permits replacing only that exact beta review with a newer
build. The lane refreshes production and beta review evidence before opening its
edit and immediately before commit. A production review, different beta review,
ambiguous result, or unreadable response stops the replacement. If the prior
review finished, the commit retains `ERROR_IF_IN_REVIEW`; otherwise it uses
`CANCEL_IN_REVIEW_AND_SUBMIT` to restart review for the new tester build.
Neither path retries with an unsubmitted release or changes production.
A commit receipt is submission evidence, not
proof of publication or delivery. Google review and managed publishing can keep
open testing unchanged until they finish. Audit the exact build afterward.

| iOS input | Meaning |
| --- | --- |
| `ARCHIVE_PATH` | Existing signed `.xcarchive` directory |
| `EXPORT_OPTIONS_PLIST` | Existing workflow-generated export options |
| `EXPORT_PATH` | Destination for exported artifacts |
| `APP_STORE_CONNECT_API_KEY_ID` | Key ID matching `~/.private_keys/AuthKey_<id>.p8` |
| `APP_STORE_CONNECT_ISSUER_ID` | Existing App Store Connect issuer ID |

Relative iOS build paths resolve from the repository root. The lane preserves
`xcodebuild -exportArchive` and the existing export/signing configuration.

## TestFlight external testing — `ios distribute_testflight`

After an iOS native upload, CI distributes that exact version and build to the
existing external **Discord Users** group. This separate lane uploads no binary.
It waits up to 45 minutes for Apple processing, writes the build's **What to Test**
notes, submits beta review when required, and requests tester notifications.
Apple beta review can keep an assigned build unavailable until approval; the
lane reports review pending separately from a build ready for testing.

```bash
cd fastlane
bundle exec fastlane ios distribute_testflight version:2.7.0 build_number:2 notes_path:/tmp/testflight-notes.txt
```

| Input | Meaning |
| --- | --- |
| `version:` / `RELEASE_VERSION` | Exact uploaded marketing version |
| `build_number:` / `IOS_BUILD_NUMBER` | Exact uploaded build number |
| `notes_path:` / `TESTFLIGHT_NOTES_PATH` | UTF-8 text file, 1–4000 bytes, relative to the repository root or absolute |
| `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `ASC_KEY_PATH` | Existing App Store Connect API key inputs |

Options override environment inputs. CI supplies a summary of the test plans
for iOS native changes since the previous native build, excluding JavaScript-only
and Android-only changes. It reads the PR test-plan sections rather than the
public App Store release notes.

The lane matches `Discord Users` without regard to capitalization, requires exactly
one matching group, and verifies that it is external before any write. It passes
the group's ID to Pilot, reports the actual group name, and independently verifies
the exact build and group assignment afterward. Missing or ambiguous matches
report available group names, IDs, and internal flags, without tester details.
Rerunning an already assigned build with pending review
or available testing skips distribution and sends no additional notification.
An assigned build that still needs review submission keeps approval notifications
enabled. Retry the failed distribution job after processing delays; no
native rebuild is required. The lane does not expire older builds or reject
another build's pending review.

Mocked distribution and actual lane-wiring checks:
`vp exec ruby fastlane/tests/testflight_distribution_test.rb`.

## Play catch-up and publication checks — `android beta`, `android audit`

Use an exact versionCode to inspect open testing without opening an edit:

```bash
cd fastlane
bundle exec fastlane android audit version_code:2001310 track:beta
bundle exec fastlane android beta version_code:2001310
```

`android beta` defaults to a read-only plan. It requires one exact **published**
internal release and refuses to overwrite a newer beta build. To submit that
existing build to open testing, run
`bundle exec fastlane android beta version_code:2001310 apply:true`.
Applying always inspects the edit's exact release status. A partially rolled out
or halted matching beta is set to `completed`; only a `PUBLISHED` release
whose edit status is also `completed` skips track writes. A completed release
that still needs review is submitted. The GET-only plan reports rollout status as unknown:
Google's `PUBLISHED` lifecycle includes partial and halted releases.
This is the catch-up path for a build already uploaded internally; routine new
native builds use `upload_beta` instead. Neither lane uploads production releases.

## Production release — `android production`

```bash
cd fastlane
bundle exec fastlane android production version_code:2001310
bundle exec fastlane android production version_code:2001310 rollout:100 apply:true
```

The same exact-build rules as `android beta`, written to the production track.
The default is a read-only plan. `rollout:` takes a whole percent from 1 to 100
(default 100). At 100 the build becomes the only production release, replacing
the live release and any draft. Below 100 it is written as `inProgress` beside
the current completed release. A build already completed on production cannot be
shrunk to a staged rollout. CI runs it through `mobile-store-android-production.yml`.

`android audit` accepts `track:internal`, `track:beta`, or `track:production`
and saves its lifecycle receipt to `output:` or a temporary file printed in the
log. A `PUBLISHED` lifecycle state includes partial and halted releases; it does
not verify a 100% rollout, an active testing track, or delivery to a tester.
The states `DRAFT`, `NOT_SENT_FOR_REVIEW`, `IN_REVIEW`, and
`APPROVED_NOT_PUBLISHED` do not confirm publication.
An empty receipt immediately after commit means publication is not yet verified.
Tester delivery also depends on account eligibility, device compatibility, and
Play Store propagation.

Mocked upload checks: `vp exec ruby fastlane/tests/android_release_test.rb`.
Lane invocation checks: `vp exec ruby fastlane/tests/native_upload_lanes_test.rb`.

## Screenshots — `ios screenshots`, `android screenshots`

The iOS lane uploads PNGs in
`app-stores/apple/screenshots/<app-store-locale>/<device>/` (captured by
`vp run mobile:screenshots -- --devices common --locales all`) as
**screenshots only** — no binary, no text metadata, no review submission.
deliver routes each image to its display slot by pixel dimensions; the `NN-`
filename prefixes set the display order inside each slot. The common iOS matrix
includes iPhone 16 Pro Max and iPhone 16 Pro portrait captures, 13-inch and
11-inch iPad landscape captures, and the iPhone Duo set. The Duo set holds both
displays (inner 2853 × 2007 open, outer 1398 × 2034 closed); deliver routes both
sizes to `APP_IPHONE_DUO`, which needs fastlane 2.241.1 or newer.

The upload expects the generated Apple locale folders `en-US`, `es-ES`, `es-MX`,
`fr-FR`, `de-DE`, and `it`. The app has one Spanish locale (`es`), so the capture
pipeline writes the same Spanish screenshots to both App Store Connect Spanish
locales; German, French and Italian each map to one. Apple's Italian locale is
`it`; Google Play metadata uses `it-IT`.

The Android lane uploads PNGs in `app-stores/google/screenshots/pixel-2/` to the
Google Play phone screenshot slot as **screenshots only**, staged into
the supply-style `en-US/images/phoneScreenshots/` structure and synced by
SHA-256 (matching leading images stay, the rest are replaced). It commits through
the review-protected Play listing runner described below.

The default iOS replay campaign produces nine images for each standard iPhone
from 17 simulator captures and, where available, a physical Live Activity
capture. Each iPad has six images. Five app locales on five devices
generate 25 native shards and 30 storefront sets, containing 228 default-listing
images (the iPhone Duo set adds eight per storefront).
Italian phone slot 07 uses `07-session-detail.png`, framed from the native
session recap, until a reviewed Italian physical Live Activity fixture exists.
CPP/ad/video campaigns keep their four app locales and five Apple locales.
The default listing uses the dedicated Apple campaign fixture described in the
[creative asset runbook](../docs/marketing/app-store-creative-assets.md).
Android and navigation smoke keep their existing fixture pin. Review every
locale/device set in the canonical upload tree before publication. Explicit
record/live captures are diagnostic; the iOS workflow requires replay for store
upload and baseline publication.

For a manual refresh, dispatch **Mobile Screenshots (iOS)** on `main` at the
release commit with `flow=app-store`, `gate=full`, `devices=common`,
`fixtures=replay`, `cpp_target=none` and `upload=true`. Confirm the intended
version is editable and inspect the contact sheets and upload result.

- Leave `locales` empty for the 25 default capture jobs across five languages.
- Run separately with `locales=zh-CN` and `publish_baseline=false` to replace
  only the five Chinese device sets in Apple's `zh-Hans` localization.
- Use `upload=false` for capture only. A failed capture blocks the upload.

For a Profile refresh, first capture with `upload=false` and
`publish_baseline=false`. Check `05-profile.png` on both iPads and the closed
iPhone Duo for the one-scroll Profile with its time and board selector.
On both standard iPhones check `03-your-crew.png` for the Climbs header capsule
and the matching climb, grade and sender in the wall sheet. Check
`04-on-the-wall.png` for the project playlist and `05-one-logbook.png` for Profile.
The upload filename stays fixed. The frame uses `09-profile.png`, while
`08-logbook.png` remains in the raw capture set. Check that the workout frame
shows pyramids and 4×4s. On iPhone 16 Pro and the closed Duo,
check the selected grade is visible above the floating Start button.
See the [capture mapping](../docs/marketing/app-store-creative-assets.md#capture-prerequisite-and-campaign-order)
before changing a story or a fixture.

**Mobile Screenshots (Android)** retains the captured images as an artifact.
For a Play refresh, `commit_to_main=true` on a manual run commits the PNGs
and triggers **Mobile Store Metadata**. See the
[listing runbook](../docs/operations/mobile-store-release.md#3-listing-material)
for automatic captures and upload checks.

### Apple Header and Search Results

`vp run store:creatives` renders `header.png`, `search-results.png` and a
`creative-assets.json` source/output manifest outside the screenshot upload tree.
These are organic App Store creative assets, not screenshot slots. The fastlane
lanes above do not upload or publish them. Use the manual Asset Library review
and placement steps in the [creative asset runbook](../docs/marketing/app-store-creative-assets.md).
Keep native captures and their locale/device identity together when generating
localized assets.

## Listing text — `ios metadata`, `android metadata`

Source of truth is the committed `fastlane/metadata/` tree (see
`app-stores/apple|google/*.md` for the pointers and the operational material
`deliver`/`supply` can't upload):

```
fastlane/metadata/
  en-US/                      # deliver (App Store Connect)
    subtitle.txt  description.txt  keywords.txt
    release_notes.txt         # "What's New in This Version"
    support_url.txt  marketing_url.txt  privacy_url.txt
  android/en-US/              # supply (Google Play)
    title.txt  short_description.txt  full_description.txt
    changelogs/default.txt    # "What's new" (see note below)
```

**The app name is always `Boardsesh` in every language.** Manage the Apple
name in App Store Connect under App Information. Keep `name.txt` out of
the metadata tree, including the default locale. The iOS upload must omit the
name even when using metadata from an older native release. On Google Play,
every `title.txt` must contain exactly `Boardsesh`. Put translated search
terms in subtitles, keywords or descriptions.

To check the Apple names without uploading anything, dispatch **Mobile Store
Metadata** from `main` with `platform: ios-name-check` or run
`bundle exec fastlane ios verify_name` from `fastlane/` with the normal Apple
API credentials. Check the reported locales in App Information if it fails.

- **`ios metadata`** updates the **editable** App Store version's text
  (`skip_binary_upload`, `skip_screenshots`, `submit_for_review: false`). It does
  not bump the version (`skip_app_version_update: true`), so an editable
  "Prepare for Submission" version must already exist in App Store Connect.
  `release_notes.txt` is the public "What's New" for that version.
- **`android metadata`** updates the Play **listing text** (title + short/full
  description) only. It deliberately skips changelogs: the Android "What's new"
  ships with the AAB through `android upload_beta`, sourced from each locale's
  `changelogs/default.txt` — so the release
  notes always travel with the release they describe.

Both push to the editable/draft listing, so a wrong value is reversible: edit
the `.txt` and re-run. In CI they run from the `Mobile Store Metadata` workflow
(manual dispatch, `platform: ios | android | all`).

`ios metadata` skips a version that is waiting for review, and
`expected_version:<x.y.z>` (used by the merge-back submission) refuses unless that
exact version is the one deliver would edit.

### Review protection on every Play commit

`android metadata`, `android images` and `android screenshots` open one edit of
their own and commit it with `changesNotSentForReview: false` and
`changesInReviewBehavior: ERROR_IF_IN_REVIEW` (`lib/play_listing.rb`). They used
fastlane supply, whose commit used the API default, which cancels a release in
review and resubmits it. The listing calls are the ones supply made, so the store
ends up the same; only the commit differs. While a release is in review, the
commit fails instead. `android draft_submission` does the same through
`scripts/mobile-store-android-draft.ts`. Tests:
`vp exec ruby fastlane/tests/play_listing_test.rb`.

## Listing images (Play only) — `android images`

Google Play's listing images are source-controlled under
`fastlane/metadata/android/en-US/images/`:

```
images/
  icon.png            # 512x512, 32-bit PNG, < 1MB (Play high-res listing icon)
  featureGraphic.png  # 1024x500, no transparency (Play feature graphic)
```

`android images` uploads whatever images are present there and leaves phone
screenshots and any image you didn't commit untouched (no sync, so a missing
image never deletes the live one). Both are derived from the app
art with `sharp`: `icon.png` is `packages/mobile/assets/icon.png` resized to
512x512, and `featureGraphic.png` is `adaptive-icon.png` centered on a #0A0A0A
background. Regenerate them if the app art changes.

This is the only way to update the Play **store-listing** icon from code instead
of the Play Console UI. Note the launcher icon inside the app comes from the
build (`adaptive-icon.png`), and the **iOS App Store icon cannot be set via
fastlane at all** — App Store Connect reads it from the uploaded build's
1024x1024 marketing icon.

## Build numbers — `ios next_build_number`, `android next_version_code`

These resolve the next build identifier from the **live store** instead of a
hand-maintained offset, and print it as `value=<n>` (written to `$GITHUB_OUTPUT`
in CI, consumed as `steps.<id>.outputs.value`). Automatic store builds and production OTA delivery
run from `main`; native tester builds also run from `release/next`.
Fingerprint gating prevents duplicate native builds.

- **`ios next_build_number`** = `latest_testflight_build_number` for the current
  marketing version (from `packages/mobile/app.config.ts`) `+ 1`.
- **`android next_version_code`** = max `versionCode` across the Play release
  tracks `+ 1` (which keeps the result above the legacy Capacitor ceiling).

Both fall back to `offset + run_number` (the previous deterministic scheme) when
the store query fails or the credential is missing — set `BUILD_NUMBER_FALLBACK`
/ `VERSION_CODE_FALLBACK` in the environment. `ios-testflight-rn.yml` and
`android-apk-rn.yml` call these and pass the fallback; the `*_offset`
workflow_dispatch inputs still feed it.

## Custom product pages — `ios cpp`

For a [playlist screenshot refresh](../docs/marketing/app-store-custom-product-pages.md#the-nine-image-story),
recapture the complete page from the current view stories. Check screenshot 3
on Kilter, Tension and MoonBoard and screenshot 5 on Spray for each device.
Previous recordings lack the manufacturer playlist scenes. For approved
pages with no editable draft, use the pinned `stage-assets` procedure below.

The CPP manifest is `app-stores/apple/custom-product-pages.json`. Create empty
App Store Connect drafts first, then capture and frame the complete image sets
before upload or submission:

```bash
cd fastlane
bundle exec fastlane ios cpp target:all action:create
cd ..
vp run mobile:screenshots -- --cpp all --platform ios --fixtures replay --theme dark --devices common --locales all
cd fastlane
bundle exec fastlane ios cpp target:all action:plan
bundle exec fastlane ios cpp target:all action:stage-assets
bundle exec fastlane ios cpp target:all action:upload
bundle exec fastlane ios cpp target:all action:submit
```

`target` accepts `kilter`, `tension`, `moonboard`, `spray`, or `all`; omitted
arguments mean `target:all action:plan`. Plan reads App Store Connect without
writing, even before native captures or fixture pins exist. It reports unresolved
local inputs and the approved keyword text, eligible opaque IDs, and existing
page assignments as structured `CPP_PLAN_JSON` log entries. Set
`ASC_CPP_PLAN_OUTPUT` to also write this report to a local JSON artifact.
Create makes missing named pages with one blank initial draft version and one
locale-only localization, without requiring captures or eligible organic keywords.
The first configured target localization selects the first App Store locale in
its manifest mapping. Every missing target's mapping is checked before any page
is created. Read-back verifies app ownership, exact name, App Store URL, version
state, and one matching version-owned localization with no promotional copy,
screenshots, previews, or keyword assignments. Repeated calls reuse
existing pages without changing their content or visibility, including approved
pages; ambiguous names, unexpected ownership, or existing pages without a current
version fail before any selected page is created. Replaced historical versions
do not qualify as current versions.
It never assigns keywords, uploads screenshots, or submits review. Drafts are
visible in App Store Connect; customers can use them after later content approval.
Set `ASC_CPP_CREATE_OUTPUT` to save verified identities as JSON.
The compound creation request links its initial version and locale-only localization with Apple's
[request-local `${...}` identifier syntax](https://developer.apple.com/videos/play/wwdc2020/10004/),
using the [documented inline localization relationship](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-appcustomproductpages).
It never copies an App Store version template. A failed POST is never automatically retried.

For CI, dispatch `mobile-screenshots-ios.yml` from `main` with `cpp_target: all`
and `cpp_action: create`, keeping the default replay settings and no capture
overrides. This Production job joins the existing store writer mutex, checks its
source commit, skips native builds/captures, and retains the `cpp-create` artifact
with page IDs, URLs, app ownership, and version states. Subsequent upload and
submit still enforce the complete image and keyword gates below.

By default, stage-assets fills existing current editable drafts with screenshots and
localized promotional text so you can submit their content for review yourself.
Dispatch from `main` with `cpp_action: stage-assets`, replay fixtures, empty
locales, and default-listing upload/baseline flags off. It uses the full native
capture matrix, source-SHA check, export validation, Production credentials,
and the shared store writer mutex. Create the named drafts separately first;
ordinary staging never creates a page or version, edits visibility, or submits review.
Every selected draft is verified before the first write. Existing keyword
memberships must remain unchanged, and new localizations remain unassigned.
Missing approved terms or keyword ID mappings do not block this explicit action;
Apple allows assigning eligible keywords later. The full upload and submit actions
still enforce every keyword gate below.

To refresh approved CPPs with **no editable version**, first run `plan` and
confirm the page links and assignments. On a manual full replay from `main`,
set `cpp_action` to `stage-assets` and `cpp_approved_versions` to a JSON
object containing the exact target names and each CPP's current `versionId`,
for example `{"kilter":"<approved-CPP-version-ID>"}` for one target. The
`approvedVersionId` in the keyword catalog refers to the app version.
Leave keyword, fixture and device overrides empty. This explicit option maps
to `ASC_CPP_APPROVED_VERSIONS_JSON` in the lane.

Fastlane verifies the native exports for all selected pages before writing.
It creates one new version per approved page, retaining the link, visibility,
deep link, promotional text and exact keyword IDs per locale. It replaces only
the new draft's own inherited screenshot copies after checking distinct IDs,
ordered filenames, byte counts, checksums and completed processing. The final
readback checks every screenshot and keyword membership. No review is submitted.

After interruption, inspect the draft ID in the log and run `plan` again.
The approval input cannot be reused for an existing draft. Only use ordinary
staging to fill an empty or compatible partial set when every locale has its
approved keyword IDs and the approved promotional text exactly matches the
checked-out manifest. Otherwise, or if inherited and replacement assets are
mixed, inspect and recover that specific draft in App Store Connect.

Upload reconciles separate CPP drafts and uploads screenshots and
localized promotional copy. Submit also creates or resumes a CPP-only review
submission, checks its exact membership, enables page links, and submits it.
Default-listing metadata and `deliver` screenshot lanes are unchanged.

Preflight requires all nine images for every selected locale/device, compatible
pixel dimensions, and target-specific capture provenance. It checks the latest
approved iOS app version's keyword field and keyword-resource eligibility, plus
assignments on existing pages. Missing keywords must be added to a future app
version and approved before using them for a CPP. Keyword assignment does not
guarantee search placement. See [Apple's keyword rules](https://developer.apple.com/help/app-store-connect/create-custom-product-pages/configure-multiple-product-page-versions/).

Apple's `appKeywords` API resources expose only opaque IDs. Supply a verified
mapping using `ASC_CPP_KEYWORD_IDS_JSON`, keyed by App Store locale and the exact
keyword in the CPP manifest, for example `{ "en-US": { "Kilter": "<Apple resource ID>" } }`.
The plan logs eligible IDs where mappings are missing; it never infers IDs from
keyword spelling or list order. Upload and submit fail before any writes when
a mapping is missing, ineligible, or assigned to a different page. These IDs
are account resource identifiers, not authentication credentials.

Identical uploads and review submissions are skipped. Interrupted uploads
resume matching reservations. Approved pages receive a fresh version when
content changes; under-review changes fail. The lane never deletes a page,
localization, keyword assignment, or screenshot. Conflicting existing draft
assets (including assets inherited by Apple into a new version) require the
owner to resolve the draft in App Store Connect before retrying. Requests have
bounded retries and processing waits; ambiguous POST failures require a rerun
so existing resources can be reconciled first. Workflow summaries show page
URLs and review states. [Apple's submission process](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-a-custom-product-page/)

Mocked automation tests run with `vp exec ruby fastlane/tests/custom_product_pages_test.rb`.
Ruby and Bundler are supplied by the existing macOS/CI Fastlane toolchain.

### Local custom product page videos

For Apple Search Results videos, follow the [Mac setup and account requirements](../docs/marketing/showcase-video.md#prerequisites-macos-only).
Run from the repository root with a screenshot dev client built from the release
source. The recorder uses live accounts by default. Run crew recordings serially.
Check the recording credentials and the [retained physical footage](../docs/marketing/live-activity-creative-captures.md#retain-and-reuse-physical-video)
before starting Kilter or Tension. The commands below use the live demo accounts.

For a partial rehearsal, `--backend local` uses seeded data. The default seed
lacks a Spray wall, so the recorder skips the Spray shots in the Kilter and
Spray videos. A complete local rehearsal needs a separate demo with a real
wall photo, traced holds, climbs and local board snapshots. For the two-phone
crew shot, verify the QR code and the joining climber's avatar on screen.
If the recorder cannot measure a required control in the native menu, stop
and check the capture flow. Keep layout checks enabled and seeded previews
separate from store assets.

```bash
kind=kilter
locale=en-US
takes="$(vp exec tsx scripts/store-videos-gate.ts takes "$kind")"
case "$kind" in kilter|tension) takes="$takes,crew" ;; esac
vp run video:record -- --kind "$kind" --locale "$locale" --only "$takes" \
  --app-path packages/mobile/.app-cache/Boardsesh.app
case "$kind" in
  kilter|tension)
    vp exec tsx scripts/import-live-activity-footage.ts hydrate \
      --target "$kind" --kind "$kind" --locale "$locale" ;;
esac
vp run video:render -- --target store-search --variant "$kind" --locale "$locale"
```

Repeat for `kilter`, `tension`, `moonboard` and `spray` in `en-US`, `es`, `fr`
and `de`. Kilter and Tension require a [reviewed physical Live Activity ending](../docs/marketing/live-activity-creative-captures.md#retain-and-reuse-physical-video).
Inspect `search-results.mp4`, its poster and provenance manifest under
`.boardsesh/app-store-creatives/<kind>/<locale>/`. Rendering is local.
The [creative asset runbook](../docs/marketing/app-store-creative-assets.md#localized-search-videos-and-asset-library-automation)
covers the separate `ios creatives` upload, placement and Apple asset review.

## Auth

iOS auth is an App Store Connect API key (same key as the TestFlight workflows):

| Env var                        | Purpose                               |
| ------------------------------ | ------------------------------------- |
| `APP_STORE_CONNECT_API_KEY_ID` | ASC API key id                        |
| `APP_STORE_CONNECT_ISSUER_ID`  | ASC API issuer id                     |
| `ASC_KEY_PATH`                 | path to the decoded `.p8` private key |

Android auth is the Play service account JSON:

| Env var                            | Purpose                                   |
| ---------------------------------- | ----------------------------------------- |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Google Play Developer API service account |

No new secrets beyond what the screenshot / TestFlight / Android workflows
already use.

## Apple Ads — `ios ads`

Manage paid Search Results campaigns from `app-stores/apple/ads.json`. This is
separate from `ios cpp`: publishing CPP keywords does not select the creative
used by paid ads. Each country campaign contains Kilter, Tension, MoonBoard,
and spray-wall exact-match groups, each linked to its matching CPP.

```bash
cd fastlane
bundle exec fastlane ios ads offline:true
bundle exec fastlane ios ads action:audit
bundle exec fastlane ios ads action:plan
bundle exec fastlane ios ads action:apply
```

Omitting `action` selects read-only `plan`. `offline:true` validates and expands
configuration without connecting to Apple and only supports `plan`.
`config:` selects another manifest; `output:` (or `APPLE_ADS_OUTPUT`) retains a
JSON report. Relative paths resolve from the repository root. Audit shows
configured ads and delivery blockers; an enabled status alone does not prove
that Apple is serving the intended artwork.

### Live campaigns and budget

Version 3 binds existing campaign, group, ad and creative IDs to four board pages.
Set the total daily allocation and the board bid ceiling in the Production
secrets `APPLE_ADS_DAILY_BUDGET_AUD` and `APPLE_ADS_MAX_CPT_AUD`. Use the same
environment variables for local live runs. Keep absolute amounts out of Git,
run logs and artifacts. Never put them in the PR description.

Set each campaign's `budgetPercent` to its share of the private daily total.
Include discovery and paused campaigns in the 100% allocation. Pausing leaves
the share unused. Cent rounding assigns spare cents to the largest remainders.
The `bidPercent` on each exact group scales its private ceiling, rounded down.
The existing shared group's keyword bids remain untouched.
The first test ends at 08:00 UTC on 30 December
2026 (19:00 Sydney). Apple enforces the end time. An unchanged expired campaign
is skipped. To extend it, review a new explicit UTC end time in a PR. Removing
an end time is invalid.

The shared discovery campaign (US, AU, ES) has its own allocation. Its budget
covers Search Match and existing keywords together. The four migrated exact
keywords must remain paused there, including after expiry. Other discovery
keywords and bids stay unchanged. The dormant Kilter campaign must stay paused.
Apple can vary actual spend by day.

### Credentials

Apple Ads authentication is separate from App Store Connect. Follow
[Apple's OAuth setup](https://developer.apple.com/documentation/apple-ads-platform-api/implementing-oauth-for-the-apple-ads-platform-api)
to obtain API access, register a public key, and obtain the client, team, and
key IDs. Keep the private key outside the repository. Local runs need:

| Environment variable | Purpose |
| --- | --- |
| `APPLE_ADS_CLIENT_ID` | Apple Ads OAuth client ID |
| `APPLE_ADS_TEAM_ID` | Apple Ads OAuth team ID |
| `APPLE_ADS_KEY_ID` | Registered public-key ID |
| `APPLE_ADS_PRIVATE_KEY_PATH` | Path to the corresponding private PEM key |

For GitHub Actions, add `APPLE_ADS_CLIENT_ID`, `APPLE_ADS_TEAM_ID`,
`APPLE_ADS_KEY_ID`, and `APPLE_ADS_PRIVATE_KEY_BASE64` to the **Production**
environment secrets. The workflow decodes the key into a temporary file with
mode 600, removes it afterward, and never uploads it as an artifact. Do not
paste private keys or tokens into PR descriptions, reports, or logs.

### Reconciliation and CI

1. Edit `app-stores/apple/ads.json` in a pull request. Keep IDs stable.
   Change budgets, bids, exact terms, statuses, Search Match or expiry.
2. Check the offline preview artifact and percentage allocation in Actions.
   Pull requests have no access to Production secrets.
3. Merge the reviewed manifest. The Apple Ads workflow uses Production
   credentials for a live plan on main. Review the proposed changes in
   `apple-ads-result`. Reports expire after 14 days.
4. Dispatch `apply` from main for the reviewed change. It plans again before
   writes. Run `audit` to check active ads and `plan` to verify zero drift.

When `APPLE_ADS_AUTO_APPLY=true`, manifest merges plan and apply automatically.
Pending ads block automatic writes. Unset the variable for plan-only merges.
Reports show fields that change and omit monetary values.
Changes to dependencies or tooling alone never trigger writes. A superseded
commit is skipped. Dispatch a fresh plan on main if needed.

The bound manifest refuses missing or substituted paid resources. Remove a
keyword to pause it, or pause a group in place. Do not remove groups or
campaigns. V1 creation fixtures are supported for tests only. A valid creative
with no eligibility field requires a running ad with no blockers. An explicit
ineligibility always blocks activation.

Apple can fall back to default artwork when a custom ad is unavailable. The
audit reports default ads, custom-ad status, and eligibility blockers; it does
not promise to permanently prevent Apple's fallback. The existing PostHog Apple
Ads dashboard remains the reporting surface.
