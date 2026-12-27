# Sharing Boardsesh highlights to Instagram Stories and Reels

Climbers can share highlights to Instagram Stories and Reels. Viewers should be able to read the Boardsesh name and search for the app even when there is no link.

## In scope

- Use one Share sheet for public catalogue climbs, public playlists, public profiles, completed sessions, monthly recaps and yearly recaps. Spray-wall climbs keep their existing sharing rules and link flow.
- Offer full-screen cards for Stories and saved images. Offer movable transparent stickers for both Stories and Reels.
- Keep the Boardsesh name legible in exported artwork. Direct sharing to Stories has a branding constraint.

## Sharing options

| Action | What the climber gets |
| --- | --- |
| Share to Story | Instagram opens with the full-screen card or a movable sticker. |
| Share to Reel | The climber picks their own video and a transparent sticker. Instagram opens with the clip and sticker as separate layers. |
| Save card | A portrait image with the Boardsesh name, ready to use in another app. |
| Save sticker | A transparent PNG with the Boardsesh name, ready to place over a photo or video. |
| Copy sticker | A transparent Board or Text sticker to paste into a video editor. |

[Meta’s developer policies, section 2.6](https://developers.facebook.com/devpolicy/#properuse) prohibit logos, watermarks and promotions in the direct Stories integration. The policy gives no explicit exception for a plain app name. [Strava’s sticker workflow](https://support.strava.com/en-us/articles/17718841-how-do-i-share-my-strava-activity-to-instagram-stories-as-a-transparent-sticker) lets the user save an image and add it to a Story themselves.

**Reels require the climber’s footage.** Boardsesh does not generate videos or animate recap cards. Climbers who already have a Reel in progress can save a transparent sticker separately.

Meta documents passing a local video and separate sticker to Reels on [iOS](https://developers.facebook.com/docs/ios/sharing-to-reels-instagram/) and [Android](https://developers.facebook.com/docs/android/sharing-to-reels-instagram). Check on both platforms that the climber can move the sticker in Instagram before posting. Separately test whether importing a saved sticker into an existing Reel preserves transparency.

## Completed sessions

Participants can switch between personal results and a recap of the whole crew for any completed group session, including private sessions. Live sessions are out of scope. The existing invite flow stays unchanged.

| Share | Example |
| --- | --- |
| My session | 12 sends · 3 flashes · V7 hardest · 1h 42m |
| Crew recap | 4 climbers · 38 sends · V8 hardest |

## Monthly and yearly recaps

The [existing recap cards](../web/og-climb.md) show a calendar for the month and a chart of sends by month for the year. Both use a landscape layout. The new formats need a portrait layout for the card and a compact layout for the sticker.

## Sticker styles

Offer Minimal and Visual for Stories, Reels and saved transparent PNGs. Minimal leaves more of the footage visible. Visual adds a graphic to the same text.

| Share | Minimal | Visual adds |
| --- | --- | --- |
| Climb | Name, grade, board and angle | Board diagram |
| Playlist | Title and climb count | Featured climb |
| Profile | Display name, sends and hardest grade | Sends by grade |
| Completed session | Sends, hardest grade and duration | Session chart |
| Month or year | Period, sends, sessions and hardest grade | Calendar for a month or monthly bars for a year |

### Beta videos

Climb → Share offers two extra transparent stickers for beta videos.

- **Board** (the `beta` artwork style) shows the climb name above the full board. The selected holds match the current mirrored view. The grade and angle sit below the diagram, for example **V8 · 40°**. The sticker leaves out the board name and field labels.
- **Text** leaves more of the video visible. Three centered lines show the climb name, the grade and angle (for example `V8 * 40°`), and Boardsesh. There’s no board diagram or app icon. If the climb has no grade, the second line shows just the angle. Direct sharing to Stories omits the Boardsesh line.

Choose Reel to pick a local clip. For a video already in progress, open **Save image or copy sticker**, choose Board or Text and tap Copy sticker or Save. Support for pasting and importing transparent PNGs depends on the receiving editor. Boardsesh accepts clips from 3 to 60 seconds without a file size limit. A Reel receives a local video and a separate sticker. Copy sticker and Save sticker to Photos export only the PNG.

### Share your beta

Open **Add beta video** on a climb to attach a link or create a reel.

- **Already have a link?** Paste a public Instagram or TikTok link and confirm in the top bar. While you enter a link, the Instagram button stays available with less emphasis.
- **Create a reel** starts with the same **Board** sticker as the Share sheet. Choose **Text** to leave out the diagram. Tap **Choose video for Instagram** and pick a clip. Instagram opens with the clip and sticker as separate layers.

Choose **None** and tap **Open Instagram** to film without a sticker. When a climb or app build doesn’t support stickers, the sheet offers **Open Instagram** directly. If Instagram isn’t installed, the button opens the website.

With a Board or Text sticker, **Choose video for Instagram** comes before **Copy caption**. Instagram can clear the iPhone clipboard when it imports the video and sticker. When you reach the caption field, return to Boardsesh, tap **Copy caption**, then switch back to Instagram and paste. On iPhones with Face ID, swipe along the bottom edge to switch apps.

On Android or when you choose **None**, Boardsesh copies the caption when you open Instagram. After posting, share the reel to Boardsesh or paste its link at the top of the sheet.

### From a video on its way to Boardsesh

Climbers who can post a video to a climb get **Share to Reels** right after they tap Post, with the same
video, the Board or Text sticker, and the caption to copy. On an iPhone the caption is copied after
Instagram has opened, for the reason above. A large video that was made smaller to post is not cut a second time for
Instagram. Any other copy that takes longer than a second shows how far it is. See
[Posting a video from a climb](../operations/hosted-beta.md#posting-a-video-from-a-climb).

A video that starts in the phone’s photos can come in from there. See
[Sharing a video to Boardsesh](#sharing-a-video-to-boardsesh).

## Sharing a video to Boardsesh

Links and text shared to Boardsesh open `/share-beta`, as before. One video opens **Which climb?** (`/share-video`, #9081), and a tap on a climb there opens the [Post screen](../operations/hosted-beta.md#posting-a-video-from-a-climb) with it.

- **It can’t hide behind a flag.** Boardsesh is in everyone’s share sheet from the first store build with it, so that build waits until posting is open to all.
- **What it suggests.** This is the same picker as in an import, with the same matching ([Choosing a climb](attempt-archive.md#choosing-a-climb)). The video’s first frame is on top. Under it are the climbs that were lit or logged around when the video was filmed. When there are none, it is the log closest to then, up to 12 hours before or after, and a send of that climb before a try. The rest of the climber’s logbook follows, newest first. The phone works the match out and never sends the filming time. Tries count as much as sends, because people film their projects. A search covers the logbook and every climb on their boards, routes included. Both come a page at a time, with a row that gets the next one. The search takes 50 boards, the most the server gives at once. Without a signal it covers the boards they downloaded. Somebody without a board is told to add one first. The time comes from the file: the iPhone’s own date with its time zone, else the date in the video’s header, which is UTC. Many apps make a new file for a share, so a header date from the last 3 minutes doesn’t count. Without a time the newest log is on top and nothing is said about a match. A climb from the search asks at which angle the board was that day, unless the board has only one.
- **One row for a climb.** However often they logged it at one angle, it is there once, with their last log of it. The one on top has the log from when the video was filmed instead. When they tried it and sent it within 12 hours, the row has the send. When they sent it on another day and only tried it since, the row has the last try and reads “Project”, as in the Logbook.
- **Who can watch.** A log doesn’t say whether its climb is a draft or was hidden, so the Post screen looks the climb up. Until it knows, it doesn’t say that everyone can watch.
- **One at a time.** For several videos, or a video among photos, the screen says that each goes on its own climb. On Android the share sheet doesn’t offer Boardsesh for more than one.
- **Who can’t post** gets [Compare tries](compare-tries.md) and a reel link instead, on the climb they pick. So does somebody whose video isn’t [full-screen portrait](../operations/hosted-beta.md#full-screen-portrait-only) on a build that can’t crop, after hearing why it can’t be posted: Compare takes any shape. Signed out, too large (over 4 GB), a full phone, no signal, a file that won’t open and a video of 0 seconds each have their own words.
- **Signed out** the sign-in screen says that a video is waiting. It opens after signing in, for up to an hour.
- **Work that is open stays.** The screen goes on top of a Post screen or an editor with changes in it, and those are there after it closes. A second share while Which climb? is open takes the place of the first. An upload that runs has its own copy and is not touched.

### Where the file goes

The path and the name of a shared video never reach a route, a log, Sentry or PostHog. The route has an id that only means something to the running app.

1. **iPhone.** The share extension copies the file to `shared-videos` in the app group, after it checks the size and leaves 100 MB free. It opens no frame, because iOS stops an extension at about 120 MB of memory. When another app sends words along with a video, only the video goes, even if there is a link in the words. With a link of its own next to it, the last of the two counts, as in expo-share-intent itself. The app moves the file to `boardsesh-shared-videos` in its own cache, which takes no extra room. What isn’t collected goes with the next share or the next start.
2. **Android.** The app gets an address and a size, and copies the file to the same folder at once, in the background. The other app can take its permission back when the activity ends. When that app doesn’t say how large the video is, the app only checks that 250 MB fits. It then copies the whole file, however large that is, and refuses it afterwards if it is over 4 GB. A copy can’t be stopped halfway.
3. **Until its screen opens** the file’s name starts with `waiting-`. Android can close the app while somebody signs in, and an update can start it over once the copy is done. The next start picks the newest one up, up to an hour old, and deletes the rest. A file on its way in is called `taking-` until all of it is there. When Android closes the app during that copy, the video is gone, and the next start opens the same screen to ask the climber to share it again. An update never does that: it waits for the next start when a share started the app, or while a video is being copied (`skipped_share` in [mobile-ota-updates.md](../operations/mobile-ota-updates.md#what-a-launch-runs)).
4. **After that** the video goes when the climber closes the screen, posts it, adds a link, signs out or changes account. Compare takes the file over. The Post screen only borrows it, so Cancel there leads back to Which climb? with the same video.

Android can close the app and keep its task. That task then starts the app again with the intent it was first opened with, or hands over a new share before the app’s JavaScript runs. A new font size or language, or the developer option Don’t keep activities, does the same to the activity alone. `with-android-share-intent.js` changes `MainActivity` for all of these: a share that the app was first opened with is dropped, and a new one is kept until it can be passed on. Whoever passes it on takes it out, so no share is handled twice. This goes for shared links too. When the task was finished, there is no saved state to tell by. For that case the patch skips a video when the app is opened from Recents.

The code is in `packages/mobile/src/lib/share-video/` and `packages/mobile/src/components/share-video/`. The picker is in `components/which-climb/`, and `use-shared-match.ts` hands it what the phone knows. `vp run mobile:ios-shots -- --story which-climb--match` draws the screen without an account.

## Full-screen cards

Give each type of share its own portrait layout with the [dark violet Boardsesh palette](../design/ai-design-guidelines.md), large type and a prominent diagram or chart. Keep the visual sticker’s stats and add the details below.

| Share | Main visual | Extra context |
| --- | --- | --- |
| Climb | Full board with every hold visible | Setter credit |
| Playlist | One featured climb | Grade range |
| Profile | Sends by grade | Profile photo and flash count |
| Completed session | Sends by grade | Flashes for a personal recap or climber count and avatars for a crew recap |
| Month or year | Calendar or monthly bars | Days climbed and flashes |

## Session privacy

Sharing a card or sticker leaves [Boardsesh visibility settings](./privacy.md) unchanged. Apply the same rules to Instagram and saved files.

- **Personal results.** Participants can preview and share their own results even if their account is private.
- **Crew results.** Participants who can still access a completed session can share the whole crew’s results for public, unlisted, followers-only and invite-only sessions. A shared image does not grant access to the session.
- **Private crew artwork.** Show group totals and participant avatars. Leave out names, handles, initials and individual scores. An avatar can still identify a climber.

### Avatar visibility

Under the [session membership rules](./privacy.md#session-members-see-each-other), a participant can see some photos only because they joined the session. Use a neutral silhouette for anyone whose identity is hidden outside the session. Their eligible sends still count toward the crew total. Apply this rule to the preview, both sticker styles and full-screen cards.

## Mobile flow

Share opens one [bottom sheet](../mobile/mobile-sheets-vs-routes.md) across all six content types on iOS and Android. Quick Share keeps the climb visible above a row of round shortcuts. A separate row opens the image and sticker options. Copy link and Share link work without rendering artwork. Highlights without a URL offer More sharing options instead. Story and Reel appear independently when installed and supported. Saving artwork works without Instagram.

Choosing an artwork destination expands the sheet. The portrait preview uses the space above the style picker. Back cancels pending work and restores the shortcuts. The style picker uses local samples and requests just the selected preview. Stories start with an unbranded Card. Reels offer only stickers and start on Board for climbs or Minimal for other highlights. Climb export starts on Board so Copy sticker is immediately available. All other exports start on Card.

| Goal | Path from a climb |
| --- | --- |
| Send a link to a friend | Share → Share link → phone’s share menu |
| Post a card | Share → Story → Open |
| Add a diagram to footage | Share → Reel → Choose video |
| Add text to a clip in progress | Share → Save image or copy sticker → Text → Copy sticker |
| Save a card | Share → Save image or copy sticker → Card → Save |

Respect the existing [climb sharing rules](../../packages/mobile/src/hooks/use-share-climb.ts), [public profile check](../../packages/mobile/src/hooks/use-profile-share-options.ts) and [playlist owner confirmation](../../packages/mobile/src/components/playlist/PlaylistShareButton.tsx). The climber decides when to post in Instagram.

## Online rendering

All six content types require a connection to create new artwork, including stickers for downloaded climbs. The backend reuses the [board renderer and recap data](../web/og-climb.md) to produce portrait cards and transparent PNGs. The phone sends the selected item, format and relevant settings, such as the board angle or recap period, time zone and board filter.

The backend checks access, calculates the visible results and returns the artwork. For a private crew recap, use the same eligible activity for counts and charts, and check avatar visibility separately. Keep private artwork out of public link previews and shared caches.

For example, a climber chooses Visual on a 40° climb. The backend draws that climb at 40°. The phone previews the sticker and passes it and the selected video to Instagram as separate layers. The video stays on the phone until the climber shares it with Instagram.

## Deployment

Deploy the GraphQL fields before the native release. The app retries session and Logbook reads without artwork fields on an older server. The website, recorded session fixtures and binaries without the native module keep their existing sharing actions.

Build new iOS and Android binaries to include the Expo module, editor discovery and Photos permissions. The public Meta app ID defaults to the existing Boardsesh app and can be overridden with `EXPO_PUBLIC_INSTAGRAM_APP_ID`. Direct Stories omit the wordmark. Reels, copied stickers and saved images include it. The sheet is localized in the six app languages. Exported labels use English, matching existing recap artwork.

The phone requests a fresh image before each handoff, including after picking a video. Image and clip files stay in app cache only for handoff. On Android the receiving editor can open them while Boardsesh is backgrounded and for 60 seconds after it returns. The picker cleanup only targets its temporary copies.

**Sharing a video in needs a store build.** The Android intent filter, the change to `MainActivity`, the iOS activation rule and `patches/expo-share-intent@9.0.0.patch` are native, so an older build never offers Boardsesh for a video, also after an OTA update. The patch replaces what expo-share-intent does with a video on both platforms, and keeps the iPhone app from crashing when a link and a video follow each other. `vp run check:mobile-patches` fails when an upgrade drops it, and `shared-video-limits.test.ts` keeps its limits equal to the app’s.

### Native methods

The `BoardseshInstagramShare` module opens the Instagram editors. The app calls it through [`instagram-share.ts`](../../packages/mobile/src/lib/instagram-share.ts).

| Method | Editor | Sticker | Caption to paste |
| --- | --- | --- | --- |
| `open` | Stories, or Reels when it gets a video | Required for Reels | No |
| `openReelWithCaption` | Reels | Required | Required |
| `openReel` | Reels | Optional | Optional |

For a Reel, Meta requires an app ID and media: a video on [iOS](https://developers.facebook.com/documentation/ios/sharing-to-reels-instagram), or a video or image on [Android](https://developers.facebook.com/documentation/android/sharing-to-reels-instagram). The sticker is optional on both. Boardsesh always sends a video. Without a sticker, iOS leaves its item off the pasteboard and Android grants Instagram read access to the video alone.

Store builds from before `openReel` don’t have the method. On those builds, and when Instagram isn’t installed, `isReelVideoAvailable()` returns false and `openReelVideo()` returns `unavailable` without opening anything.

The video and sticker must be files in the app cache. Meta asks for a video of 3 to 60 seconds, and recommends under 50 MB on iOS. The native methods don’t check either limit. On iOS the whole video is written to the clipboard and loaded into memory on the way, so a screen that sends one should bring it within those limits first.

Instagram can clear the iPhone clipboard while it imports a video, so a screen that offers a caption also needs a way to copy it again.

## Cutting a clip on the phone

`packages/mobile/modules/video-cut` writes a trimmed copy of a local video, so Instagram can receive the part the climber picked. The original file is never changed.

- **Input.** A video in the app's cache or documents folder, plus a start and end in seconds. A link that leads out of those folders is refused.
- **Output.** A new H.264 and AAC `.mp4` in the cache folder `video-cut`, inside 1080 × 1920 either way up and never enlarged. Sound is dropped when muted. The location and other metadata of the original are left out. The caller deletes the file. A failed or cancelled cut removes its own, but an app that is killed halfway, or right after handing a video over, leaves its file there. The next launch deletes what is over an hour old (`sweep-clip-leftovers.ts`). It does the same in `boardsesh-reel-clips`, where a cut that already went up is copied to for Instagram.
- **Accuracy.** Every cut is re-encoded, so it starts and ends within one frame of the request. On Android it opens on the frame that was on screen at the start, and the sound can run up to 27 ms past the end because AAC comes in fixed blocks. Sound that starts before the picture or outlasts it is left out. That avoids black at either end, but the result can be shorter than asked for.
- **Size.** With `maxBytes` the phone gives up detail to stay near that size, and never length. Boardsesh asks for 45 MB, for the 50 MB that Meta recommends. iOS gives the limit to the export (`fileLengthLimit`). A copy whose picture ended before the length that was asked for would fail with `ERR_CUT`, though we never saw one. Android has no such limit, so it works out the bit rate that fits next to the sound, 5.4 Mbit/s for a minute, and only uses it when media3 would have picked a higher one. A copy that fits anyway comes out as it did without a limit. Both end up over the limit rather than write an unwatchable picture: on iOS a restless one, on Android one of more than about two and a half minutes. Builds from before `limitCut` leave the limit out.
- **Still parts.** When a cut ends on a frame that stays up, as in a screen recording, that frame is held to the end. A range that starts or lies inside such a still works too.
- **HDR.** Clips become standard range. On Android this needs Android 10 and a graphics driver with `GL_EXT_YUV_target`. Without either, an HDR clip fails with `ERR_CUT`. The Android emulator has no such driver, so test HDR on a phone.
- **Limits.** Keep the app open while cutting. iOS stops the export when the app goes to the background, which also ends in `ERR_CUT`. `cutVideoAgainWhenBack()` in `lib/video-post/phone-copy.ts` starts such a cut over once the app is back. Clips above 60 frames a second keep their frame rate.
- **Older builds.** `isVideoCutAvailable()` is false in a browser and in binaries without the module. Hide the feature there.

Android uses `androidx.media3:media3-transformer` at the version `expo-audio` pins. Gradle picks the newest media3 it finds for each library, so move them together or the app mixes versions. `video-cut-module.test.ts` checks this. The module adds four Android libraries, about 1.2 MB before shrinking.

### Drawing on the clip

The same module can put the clip in a frame of another shape and burn pictures into it. This is for the video editor (#9080). The editor previews with React Native views over a player. For the finished copy, each sticker is handed over as a picture of the view the climber saw, so the cutter never draws text or boards itself.

- **Frame.** `cutVideo` takes a size of at most 1080 × 1920 either way up. `fill` crops the clip around a focus point, `fit` shows all of it on black.
- **Zoom.** `frame.zoom` makes a clip that fills the frame up to twice as large, around the same focus point. 1 is `fill` as it always was. The phone holds it back so that at least 540 of the clip's own pixels stay across the frame, half of what the copy has: a landscape clip in 1080p stops at 1.125, one in 720p doesn't zoom at all. `zoomFor()` in `@boardsesh/video-edit` gives the same limit for a preview, from the clip's size in pixels after rotation. Layers and an opening don't zoom, and neither does a clip that is shown whole. [Crop](../operations/hosted-beta.md#cropping-a-video) on Post uses this.
- **Layers.** Up to 20 see-through PNGs, each with a place, width, turn, and start and end time. They are drawn in order, the last one on top. Times count from the start of the cut. A layer whose time lies outside the cut is not drawn, and one that hangs over the edge of the frame is cropped.
- **Opening.** One picture that fills the frame before the clip starts, for up to 10 seconds. Unlike a layer it adds time: the clip, its sound and every layer start after it. It is silent, also in a clip with sound. The picture shows whole on black. `maxBytes`, the progress and the length check all count it.
- **Errors.** `ERR_FRAME` is a bad size or focus, or a zoom below 1. `ERR_LAYER` is a picture that is missing, damaged or outside the app's folders, or numbers that make no sense. The cut then fails. It never leaves a sticker out in silence.
- **Pictures of views.** `snapshotView(ref, { width })` writes one mounted view to a PNG in the cache folder `view-snapshot`, at any width up to 4096 pixels. The view may sit outside the screen. Give it `collapsable={false}`, wait for its images' `onDisplay`, and use `boxShadow` for shadows: Android's `elevation` is left out. A view that holds a video, a GPU view or a blur is refused with `ERR_SNAPSHOT`. That is also the code when the picture cannot be drawn or written. The caller deletes the file.
- **Older builds.** `isVideoEditAvailable()` is false in a binary that can only cut. Such a binary answers a frame or layers with `ERR_UNAVAILABLE`. `isVideoOpeningAvailable()` is the same for an opening: it is handed over with `openWith`, a function of its own, so the older ones kept their arguments. `isVideoZoomAvailable()` is the same for a zoom, with `zoomTo`. As one more field in the frame, an older build would leave the zoom out and cut something else than the climber chose.
- **A new build for the zoom.** `zoomTo` is native code, so it changes the native fingerprint on both platforms. Testers need a new build before they can zoom, and before they get the over-the-air updates that come after it.

Without a frame and layers, a cut takes the path described above.

Why it is built this way:

- **Colours.** The pictures' sRGB values go into the video unchanged, so grey 128 is stored as 127 or 128. Players differ in how they show a video's midtones, so a sticker always matches the footage around it, not the screen's own colours.
- **iOS** draws the layers in its own `AVVideoCompositing` class. Apple's `AVVideoCompositionCoreAnimationTool` changed the colours of the video itself, stored grey 128 as 135, and took about twice as long.
- **Android** paints all layers into one picture as large as the frame and paints it again only when a layer comes or goes. media3 takes at most 15 pictures in one effect. It also multiplies colours by their alpha itself, while Android's bitmaps already are multiplied, so the picture is converted first. Otherwise half see-through edges come out too dark.
- **Pictures of views on iOS.** `CALayer.render(in:)` ignores `zPosition`, which React Native uses to put a view's background and border behind its children. It also leaves out a layer that is only a shadow, which is how React Native draws `boxShadow`. So the module orders the layers and draws those shadows itself, and puts everything back before the screen is drawn again.
- **An opening on iOS** has the first part of the clip under it, out of sight, and the clip itself goes in after that. That is only for the frame times, which AVFoundation takes from the clip (`sourceTrackIDForFrameTiming`), so the opening runs at the clip’s own pace. Over an empty stretch the compositor would be asked for frames too, but at the pace of `frameDuration`. The sound goes in at that same time. The opening is an instruction of its own that asks for no track. As one instruction with the clip, the export sometimes stood still for ever: on CI’s Macs `testOpening` did in 62 of 594 runs, and as two instructions in none of 844. Cancel ends the cut at once and never waits for AVFoundation: on one of CI’s Macs the start of an export took 14 seconds, and JS calls Cancel on its own thread. Each Swift test has 3 minutes. After that it prints what every thread waits for and fails under its own name.
- **An opening on Android** repeats the clip's first frame, 30 a second, and moves every frame after it. media3 would take a picture as a clip of its own, but then the clip after it goes through another decoder and another start, and the cut has to be exact to a frame. An audio processor on the whole composition writes the silence and leaves out the sound from before the cut, by itself and not from the decoder's own trimming.
- **Stills.** A screen recording can hold one frame for seconds. When a layer comes or goes in that time, the cut gets an extra frame to show it on.

The place of the clip is worked out three times: in `placeVideo()` for the preview, in Swift and in Kotlin. `packages/shared/video-edit/src/test-cases/placement.json` has the numbers all three are tested with, so change it there first. A change to that file alone also starts the Swift and Kotlin jobs on a PR.

The Swift tests run on a Mac without a simulator, and the Android tests run with Robolectric. Neither covers OpenGL, a phone's own encoder or a real React Native view, so check those on phones before a release. Include a sticker with text, a border and a `boxShadow`.

## Release checks

- On an iPhone and an Android phone, verify that the configured Meta app ID opens each Instagram editor. Check that a sticker moves independently of the climber’s video. Opening the editor must never post automatically.
- When a screen sends a video on its own, open it on both phones with and without a caption. Check that the video arrives with no sticker layer and that the caption pastes.
- For all six content types, compare the card and each available sticker with the selected item. Check the climb angle, board holds, grade format and recap period where relevant.
- Save a card and each sticker style. Copy Board and Text stickers and paste each over a clip in an editor with PNG paste support. Check that the Boardsesh name is legible and the PNGs retain transparency over light and dark footage.
- Check a private crew recap with a hidden participant. Verify the totals, silhouette and absence of names. Revoke access and confirm that the former participant cannot create another export.
- Share a video from Photos and from Google Photos, with the app closed and with it open. Try a 4K one over 250 MB (it is made smaller when you post it), an iCloud one that isn’t on the phone, and the same one twice. Share an Instagram link after that: it still opens the beta sheet.
- Share a video while the editor has changes in it, while an upload runs and while signed out. Nothing that was open is lost.
- Try sharing offline. Keep available link actions usable and let the climber retry artwork generation after reconnecting.

## Deferred

The tappable “Open in Boardsesh” attribution is a separate partner request.
