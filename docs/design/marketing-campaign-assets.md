# Marketing campaign screenshot provenance

These 16 images are genuine Boardsesh screenshots. They supply the marketing homepage, the About page and the board app guides with separate iOS and Android previews.

- **iOS (7):** native captures from 19 September 2026. The five board, queue, and wall-status images retain the original store campaign captures. `profile-overview.webp` was refreshed after the multiboard profile changes merged in PR #5579, replacing the earlier profile-chart screenshot. `spray-wall.webp` was captured separately (see the end of this page). They contain replayed test-account activity; the shared queue is the real native queue UI backed by the recorded crew scenario.
- **Android (8):** all eight were retaken at 739 × 1600 on the current app in PR #8098 (merged 24 November 2026), replacing the September set, and `workouts.webp` became a direct capture of the Session tab's workout builder (it first arrived in PR #8035 as a crop of a Play Store shot). Both platforms show this one workouts image. PR #8098 did not record the Android device, raw PNGs or run identifiers, so the Android rows in [Sources](#sources) and [Capture record](#capture-record) describe the replaced September set.
- **Browser (1):** `web/kilter.webp`, added in PR #8098, is a capture of the whole desktop browser window on app.boardsesh.com/climbs with a Kilter Board at 40°, tabs and address bar included. The account avatar was replaced with the neutral placeholder, and the window's rounded corners are transparent.

## Sources

- App JavaScript source for the ten original images: commit `d70cbded942b6233783cf5d2ab6cdf4c4f44992c` (PR #5575). The two refreshed profiles use mobile source from `5d1446a3aec5e2a0b3edef4b838b135756677112` (PR #5579), captured from rebased marketing checkout `cdc942eae803f5a62df56f97c878c4a63b80411c`. Both capture rounds loaded JavaScript through Metro with screenshot mode enabled, locale `en-US`, dark appearance, and the default platform rendering variant.
- Campaign reference: [Android store gallery](https://pub-ce4091dbd55b4b71b1c59a2461a28360.r2.dev/store-screenshots/android/17e879fe779c2bcc1ad3472481a041b23415dd47ad37c2531e8fdedd84dbd1ca/index.html). These marketing files are fresh native captures of the campaign replay scenarios listed below, not crops extracted from the framed gallery.
- Replay fixtures: the ten original images use archive SHA-256 `0f4f7bf934deca6654e148cae8f8ac608fc26eef964a5401e8f8ae6fa0df40d4` (274 files; 1,571,502 bytes). The two refreshed profiles use the updated [`app-stores/screenshot-fixtures.json`](../../app-stores/screenshot-fixtures.json) pin, SHA-256 `38e69960658f88d0c5e52f22df58f4ccc4d7650cd1f348072b391382b106f42d` (333 files; 1,638,311 bytes). Both verified archives freeze activity at `2026-09-19T01:04:05.000Z`. The updated fixture includes the consistent multiboard history and historical recap described in [fixture documentation](../qa/mobile-screenshot-fixtures.md).
- iOS native client: cached `Boardsesh.app`, version `2.6.0`, build `1`; `Boardsesh.debug.dylib` SHA-256 `18b0932b0dfcd3caff4d8d4ad4bc8c034058321c74d4d0b3e361460459e3c9a9`. Captured on an iPhone 16 Pro simulator running iOS 26.5 at 1206 × 2622 pixels.
- Android native client: GitHub release [`rn-android-dev-880`](https://github.com/boardsesh/boardsesh/releases/tag/rn-android-dev-880), artifact `boardsesh-dev-android.apk`, SHA-256 `ed97598cc05f9a02036a2c01168119e2e37719e1e6ee54097c4e9187d9de803f`. Captured on the API 36 arm64 emulator at 1080 × 1920 pixels, density 420.

## Capture record

The source PNGs were captured locally through Maestro. The identifiers below are local Maestro run directories, not GitHub Actions run IDs. Working PNGs, flows, and logs are retained in the ignored `.boardsesh/marketing-campaign/` directory for the ten original images, and `.boardsesh/marketing-profile-refresh/` for the two refreshed profiles. These directories are not published asset stores. Both rounds reused the native clients and device resolutions listed above.

| Platform | Shots | Local run identifier |
| --- | --- | --- |
| iOS | Kilter, Tension, MoonBoard | `ios-primary-run/2026-09-19_141253/ios-primary` |
| iOS | Wall status | `ios-session-run/2026-09-19_141442/ios-session` |
| iOS | Shared queue | `ios-queue-run/2026-09-19_141659/ios-queue` |
| iOS | Refreshed profile overview, top of Progress | `ios-run/2026-09-19_153854/ios-profile` |
| Android | Kilter, Tension, MoonBoard | `android-primary-run/2026-09-19_141306/android-primary` |
| Android | Wall status, shared queue | `android-session-run/2026-09-19_141430/android-session` |
| Android | Refreshed profile overview, top of Progress | `android-run/2026-09-19_153855/android-profile` |

Each original is under its run's `takeScreenshot/<platform>/<shot>.png`; the refreshed raw files are named `profile.png`. The ten older canonical working copies are `.boardsesh/marketing-campaign/native/<platform>/<shot>.png`. Refreshed profile originals remain under the new run directories listed above.

The capture used the existing screenshot environment and replay backend from `scripts/mobile-screenshots.ts` and `scripts/lib/screenshot-backend.ts`. The capture work did not modify native app code. Simulator access used the repository lease guard. App data and keychains were preserved; the original Android client installation used `adb install -r` and was reused for the profile refresh.

To reproduce the refreshed profiles, fetch the current pinned fixture with `vp run mobile:screenshot-fixtures-fetch`. For the ten older surfaces, use their recorded fixture pin above. Then start the normal screenshot replay environment with `--keep-keychain`, and use a cached native development client as described in [iOS screenshot documentation](../qa/ios-simulator-screenshots.md). Select locale `en-US`, dark appearance, and the default rendering variant. The following navigation uses existing screenshot deep links and real native controls:

1. Open `com.boardsesh.app://climbs?screenshotOpenFirst=1&screenshotBoardIndex=0`, then indices `1` and `2`, for the three board views.
2. Open the first board's list, select **Guessing Games**, close its play drawer, and capture the persistent **Lightest Pair of Shorts** wall status. The local selection and the crew's on-wall climb are intentionally different.
3. Open `com.boardsesh.app://join/00000000-0000-4000-8000-000000000101`, join **Friday board crew**, confirm two climbers, open the current climb, then expand the queue to show six climbs and the contributor avatars.
4. For the refreshed profiles, open `com.boardsesh.app://profile`, wait for `progress-tab-loaded` and the beta shelf loading state to finish, then return upward to `profile-board-overview` without centering. Capture the top overview with the three ranked board rows collapsed, matching the updated store Maestro flow. Do not scroll to the removed donut chart.

The iOS on-wall status uses its native title chip and Marco avatar. Android uses the native **ON THE WALL · MARCO** banner. The queue shows the recorded test crew's actual native session state, including contributions by Marco and Test User. The refreshed profile overview shows 254 climbs sent across nine board layouts. Its first three ranked rows are MoonBoard Masters 2017 (37 sends, best V4), Kilter Homewall (33 sends, best V8), and MoonBoard Masters 2019 (31 sends, best V4+). These are illustrative replay captures, not current live usage counts.

## Image processing and verification

Only proportional downsampling and WebP encoding were applied. The complete native screen is preserved; there are no composited controls, relabeled platforms, AI-generated pixels, or baked-in marketing frames. The website supplies any decorative framing and detail crop with CSS.

Processing used Sharp: `resize({ height: 1600, withoutEnlargement: true }).webp({ quality: 87, effort: 6 })`. iOS exports are 736 × 1600 pixels. The September Android exports were 900 × 1600; the PR #8098 Android set is 739 × 1600. The English captures are reused across marketing locales, always from the selected native platform.

Every final image was decoded and visually inspected. The board holds are loaded, both queues show six climbs with contributor avatars, wall status survives browsing another climb, and each refreshed profile shows its title, totals, all three ranked rows, and the expand control clear of native navigation. The ten older WebP hashes were verified unchanged when the profiles were replaced. The new `profile-overview.webp` filenames also prevent cached marketing image URLs from continuing to show the previous profile composition.

All paths below are relative to `packages/web/public/images/app/`. Raw SHA-256 refers to the original PNG; output SHA-256 refers to the committed WebP. Sizes and output hashes were rechecked on disk on 7 December 2026.

| Asset | Source size | Output size | Bytes |
| --- | --- | --- | ---: |
| `ios/kilter.webp` | 1206 × 2622 | 736 × 1600 | 94,494 |
| `ios/tension.webp` | 1206 × 2622 | 736 × 1600 | 64,674 |
| `ios/moonboard.webp` | 1206 × 2622 | 736 × 1600 | 44,990 |
| `ios/queue.webp` | 1206 × 2622 | 736 × 1600 | 70,874 |
| `ios/wall-status.webp` | 1206 × 2622 | 736 × 1600 | 92,276 |
| `ios/profile-overview.webp` | 1206 × 2622 | 736 × 1600 | 54,502 |
| `ios/spray-wall.webp` | 1320 × 2868 | 736 × 1600 | 104,570 |
| `android/kilter.webp` | not recorded | 739 × 1600 | 100,152 |
| `android/tension.webp` | not recorded | 739 × 1600 | 74,804 |
| `android/moonboard.webp` | not recorded | 739 × 1600 | 50,210 |
| `android/queue.webp` | not recorded | 739 × 1600 | 70,814 |
| `android/wall-status.webp` | not recorded | 739 × 1600 | 63,456 |
| `android/profile-overview.webp` | not recorded | 739 × 1600 | 52,158 |
| `android/spray-wall.webp` | not recorded | 739 × 1600 | 115,552 |
| `android/workouts.webp` | not recorded | 739 × 1600 | 53,018 |
| `web/kilter.webp` | not recorded | 2034 × 1881 | 243,444 |

Total: **1,349,988 bytes** across 16 files.

| Asset | Raw PNG SHA-256 | WebP SHA-256 |
| --- | --- | --- |
| `ios/kilter` | `597850a3b67ab821b8c43c4e568b70af46aec52d818478029b2554e416f72581` | `9589b70d12cf2546373a72f471b7c472fb42b65711d2e8401f6c7f0b97a94c80` |
| `ios/tension` | `7e4116ac664724acd2d0feaec37aabc282e0e20a97a1fce0f0f2519743c9a437` | `a315533e60a2125a59423dce763c2d038046859d408b840a3fbe93560c03dd8a` |
| `ios/moonboard` | `fd765d4f29ca1ac258b16bc37fd2e4f672072f9fcde4ada07dd085310b58bbc1` | `206dbb52767dbc289fbf5d200474e0271016362977ffedfa76af47c53d1bdac2` |
| `ios/queue` | `9698243244fdb1dfc7d6f39d4e683d7007178c4f9182433a51e0cc73c79d4c1a` | `b4fb612eea9686ce922677dd90fff9b8e117df36e2e94492ba03e0ab7731ccb3` |
| `ios/wall-status` | `fdb8eec4e899020dce2fa63c43df51c5ee83436f832c94f66e0f77d3ca33136d` | `a2e42f21aba84312a38b8968e2a6ff319c6292db4d2a8777a941bff5aacc6e48` |
| `ios/profile-overview` | `581d8aee67ab0fc6cc97d2c14d9383231ce2892cd722713bd5ba8409dbc13053` | `c60d933f7dd797449ba0b5dad8b7c99eb334afd128ea215eed3340f362901ed2` |
| `ios/spray-wall` | `31147170e246160450bd086527cae40da1d81e066c675a5ec27c91a696269c76` | `495821398b8d370a3f35b0b75ea3268e17f511a5a29806b00416da08bb6579ea` |
| `android/kilter` | not recorded | `1c86e6c5e4bd8d5a49edc156ef1a1c0e633cca618a0c831ef42d825a7b10e736` |
| `android/tension` | not recorded | `5663b24738162ce883e023a3c2fbc74d8939f4d02e965dbeecd758dc3431a324` |
| `android/moonboard` | not recorded | `e4d3bbff222b59e5e163e59bbe7f74428d795da35a8a84c5d0dadfd6235dda52` |
| `android/queue` | not recorded | `569d1aa4798876465fb8b312d57a4347124be84ad616462ba01b55a2d1b6f50a` |
| `android/wall-status` | not recorded | `a414eceaff949a62956a375cac511f00ada988d0b3824ba667ad1074367e8021` |
| `android/profile-overview` | not recorded | `91f2cc5acd1b7436aaca19da12269de1a5b4c389b33cfdea6b156816e3ea30d0` |
| `android/spray-wall` | not recorded | `674d24b8cf0dbd067b858c454dd4d9037817f3fd0987f484b42e89f9b07d758f` |
| `android/workouts` | not recorded | `c837195cd326cfb7fb525f1902ab63f9ada1094cb5d1548b2a3d6ad4306caacc` |
| `web/kilter` | not recorded | `b9b991de989c7d6ff50001064a1e61edb0fb86203823a8f50529a6f56213a934` |

The iOS `spray-wall` image comes from a different device than the rest, which is why its raw size differs: an iPhone 16 Pro Max simulator.

To reproduce `spray-wall`, open the first climb on the demo spray wall (slot 6 of the showcase roster, see `docs/marketing/showcase-video.md`) live against production, capture the play view, and process it with the same Sharp settings as above. The pinned replay fixture has no spray wall, so the replay environment cannot produce this shot.
