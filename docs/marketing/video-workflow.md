# Marketing videos and Instagram Reels

Create a project under `marketing/videos/<id>/`. Commit its recipe, small text files and asset references. The PR comment carries the public preview, then the permanent URL. **Anyone can watch the finished cut or read the caption.** Include only material cleared for public use. Original uploads stay private.

## Make a first cut

Install the workspace with `vp install`, make FFmpeg and ffprobe available on PATH and run `vp exec playwright install chromium`. The starter needs no storage credentials or mobile device.

```sh
vp run video:new -- year-recap
vp run video:preview -- year-recap
```

Watch `.boardsesh/marketing-videos/out/year-recap.mp4`. Edit `marketing/videos/year-recap/video.toml` and run the preview again. The starter includes a title template and a custom animated outro. Both use the same canvas renderer. Ask Codex to use the `$marketing-video` skill for the same workflow.

### Add footage, images or music

With the author settings below, run the import once per file. The optional last argument names the asset, which lets you keep personal filenames out of the public manifest.

```sh
vp run video:add -- year-recap ~/Downloads/climbing.mov climb
vp run video:add -- year-recap ~/Downloads/music.mp3 beat
```

The CLI uploads each file by SHA-256 to private R2, verifies the stored bytes and caches a local copy. `assets.json` contains names, extensions and hashes. A clean checkout with source access downloads and verifies missing files on preview. Use a new import to replace an asset. Files can be up to 2 GiB each. Use MOV, MP4, M4V or WebM for footage, JPEG, PNG or WebP for stills, and WAV, MP3, M4A, AAC or FLAC for music.

### Combine scenes

This example uses both imports above, the starter outro and [mobile stories](../mobile/mobile-stories.md). Durations and offsets are in seconds. Reorder or remove scenes freely.

```toml
id = "year-recap"
format = "reel"
music = "beat"

[[scenes]]
type = "clip"
asset = "climb"
start = 1
duration = 3
fit = "cover"
muted = true

[[scenes]]
type = "app"
story = "year-recap-player--top-board"
duration = 5

[[scenes]]
type = "app"
story = "year-recap-player--top-board"
platform = "android"
duration = 5

[[scenes]]
type = "title"
text = "What was your most climbed board?"
subtitle = "Open your year recap"
duration = 3

[[scenes]]
type = "custom"
file = "scenes/outro.js"
duration = 2
```

| Scene | Author controls |
| --- | --- |
| `clip` | Defaults to the first frame, original sound and `fit = "contain"`. Use `cover` for a centre crop. Music loops under the cut. |
| `app` | iOS by default. Choose Android on individual scenes. The recorder waits for a ready view and signals playback after recording starts. Use sample data only. |
| `title` | Set `text` and an optional `subtitle`. Preview the line breaks. |
| `custom` | Define synchronous `window.drawFrame({ ctx, width, height, frame, frames, progress, colors })` in a scene file. Draw on the supplied canvas using the frame index or progress from 0 to 1. Inter Tight and italic Instrument Serif are available. Keep the canvas size fixed. No network or imports. |

For local app recordings install Maestro and Java 21. iOS needs macOS, Xcode and the iPhone simulator. Android needs the Android SDK, a hardware-accelerated emulator and `JAVA_HOME` pointing at Java 21. The recorder uses the mobile screenshot harness. `SCREENSHOT_APP_PATH` and `SCREENSHOT_APK_PATH` can point at matching development builds. Without overrides the harness resolves or builds them. Preview reuses matching takes and skips platforms without scenes. Keep individual recordings at 170 seconds or less.

Output is 30 fps H.264 with stereo AAC. `reel` is 1080 × 1920 and at least three seconds. `landscape` is 1920 × 1080. Limit a project to 200 scenes, 15 minutes and 300 MB of encoded output. CI permits regular text files only, each up to 256 KiB. Keep project IDs lowercase with digits and hyphens, matching the directory name.

## Choose whether to post

**By default merging only archives the video.** To publish a Reel to the Boardsesh business account on merge, review `caption.md` and add the following section to `video.toml`.

```toml
[publish.instagram]
post_id = "year-recap-2026"
caption = "caption.md"
share_to_feed = true
```

Only `format = "reel"` accepts this section. `share_to_feed` defaults to true. Captions are plain text with 1–2,200 characters. A post ID is unique across the account. Keep the same ID through edits and retries. Once published, that ID will only update the archive. Use a new ID solely to request another post.

The review records the destination account and whether the post already exists. Changing accounts invalidates that review. Preview again before merging. An edit marked **Already published** stays archive-only, including on release retries.

## Review and merge

1. Open a PR against `main`. Check the **Marketing videos** comment for the head commit, each public preview, the caption and whether merging will post. The video check feeds `ci-status`. Every changed project must pass. Removing an entire project leaves archived videos and existing Reels intact.
2. Watch the cut through to the end. Check sound, crop, animation and captions. Caption-only edits reuse the verified MP4 when available. The preview has a 30-day lifetime. A daily job renews open previews from day 25 using the same bytes.
3. For a fork, a maintainer must review the exact source, project references and output intent. Run **Marketing Video Preview** on `main` with the completed **Marketing Video Capture** run ID and full approved head SHA. Repeat after every push. If the waiting CI job has already failed, rerun failed CI jobs after the preview passes.
4. Merge only the reviewed revision. The release checks the successful status, recipe, posting instructions and MP4 digest. It promotes the reviewed bytes before posting. Use `https://videos.boardsesh.com/<id>/<sha256>.mp4` from the updated comment for embeds. A subsequent edit gets its own URL if the bytes change.

Capture runs with read-only repository access. Only sample app takes travel through short-lived Actions artifacts. The trusted workflow reads project text from Git objects, checks every asset hash, and runs custom code inside a networkless renderer without credentials. Source downloads, review receipts and Instagram tokens stay out of PR artifacts. The renderer and publishing workflows come from `main`. Merge changes to that tooling before relying on them in a video PR.

A new caption-only PR can skip both simulators. The capture job checks the public output checksum and MP4 availability for the same render inputs. The trusted job verifies the approved file against its private index before reusing it. A missing public file triggers a fresh recording.

After a successful preview, a rerun or failed renewal can block the commit again. GitHub requires [both the check run and the commit status](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) when they share the required name `ci-status`. The preview workflow can clear its own block only when the actual Actions check exists. If daily renewal keeps failing, the block starts on day 29 to keep the link valid through the next scheduled attempt.

## One-time production setup

1. Apply [Cloudflare configuration](../operations/cloudflare.md) on `main`. Verify both custom domains, CORS and the 30-day `previews/` lifecycle rule. New buckets can require a second configuration pass for lifecycle rules. Check that the two private buckets have no public domains.
2. Create separate bucket-scoped S3 API credentials. Set `VIDEO_R2_ENDPOINT` to `https://<account-id>.r2.cloudflarestorage.com` locally and in the GitHub **Production** environment. Use the 32-character account ID.
3. Configure the pairs below in a local secret manager for authors and the protected **Production** environment for CI. Restrict the environment to trusted main workflows. Never commit secrets or paste their values into a PR.
4. For Instagram, connect the Boardsesh professional account to the Meta app using [Instagram Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started). Confirm `instagram_business_basic` and `instagram_business_content_publish` access using [Meta’s publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing). In **Production**, set `INSTAGRAM_USER_ID` to the numeric Instagram account ID and `INSTAGRAM_ACCESS_TOKEN` to its long-lived token. Confirm the token belongs to that account.
5. Verify first with an archive-only starter PR. Check that an invalid scene blocks it, a fix produces a playable link, and the promoted file matches the preview digest. The automated tests simulate Instagram. Use a real post ID only for an approved release.

| Credential pair | Bucket access |
| --- | --- |
| Author `VIDEO_R2_ACCESS_KEY_ID` and `VIDEO_R2_SECRET_ACCESS_KEY` | Read and write `boardsesh-video-assets` only. Read-only access suffices to preview existing projects. |
| CI `VIDEO_PREVIEW_R2_ACCESS_KEY_ID` and `VIDEO_PREVIEW_R2_SECRET_ACCESS_KEY` | Read `boardsesh-video-assets`. Read and write `boardsesh-video-previews` and `boardsesh-video-state`. |
| CI `VIDEO_RELEASE_R2_ACCESS_KEY_ID` and `VIDEO_RELEASE_R2_SECRET_ACCESS_KEY` | Read and write `boardsesh-video-previews`, `boardsesh-videos` and `boardsesh-video-state`. |

`boardsesh-video-assets` holds originals. `boardsesh-video-state` holds private review receipts, approved cut references, Instagram records and encrypted refreshed tokens. Retain both. Only `boardsesh-video-previews` at `video-previews.boardsesh.com` expires objects. `boardsesh-videos` at `videos.boardsesh.com` retains approved cuts permanently.

## Recovery

| Symptom | Action |
| --- | --- |
| Missing or failed preview | Fix the project or storage setup. Rerun **Marketing Video Capture** for the current commit, then rerun failed CI jobs. Capture artifacts expire after two days. If GitHub no longer offers reruns, push a new revision for review. |
| Release failed | Read the merged PR comment. After fixing the cause, run **Marketing Video Release** on `main` with that merged PR number. Only files already promoted by that exact review can resume after expiry. An identical file from a different release cannot replace a missing preview. Submit a new reviewed revision if needed. |
| Instagram timeout | The job checks the saved container once per minute for up to five minutes. Only confirmed unpublished transient failures retry, up to three times. Check the live account if the outcome stays uncertain. Resume the original release to reconcile the same record. Never delete the record or assign another ID to recover. |
| Reel published without a link | Publication is final. Reruns can retrieve a missing link when a media ID is available. If Instagram omitted the caption, check the live post. |
| Token expired or revoked | Replace the long-lived token in **Production** and resume the release. The Monday maintenance run refreshes valid tokens at least 24 hours old and stores each refresh encrypted using the bootstrap token. Rotation starts a new chain. |

The account and post ID identify one private record. Conditional R2 writes claim the container before the publish request, including when releases compete. A lost response leaves a pending record until Instagram confirms the outcome. Never republish just to restore a link.
