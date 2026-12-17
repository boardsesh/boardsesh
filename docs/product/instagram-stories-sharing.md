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

Climb → Share → Beta creates a compact transparent sticker. The title sits directly above the full board. The selected holds match the current mirrored view. One line below the board shows the grade and angle, for example **V8 · 40°**. The layout leaves out the board name and field labels.

Choose Reel to pick a local clip, or use Copy sticker or Save sticker to Photos for a video already in progress. Support for pasting and importing transparent PNGs depends on the receiving editor. Boardsesh accepts clips from 3 to 60 seconds, up to 50 MB. A Reel receives a local video and a separate sticker. The clipboard and saved files contain the PNG only.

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

Use the existing Share button to open one [bottom sheet](../mobile/mobile-sheets-vs-routes.md) across all six content types on iOS and Android. Show a preview that updates when the climber switches between Card, Minimal and Visual. Offer Instagram Story, Instagram Reel, Save to Photos, Share link and Copy link where applicable.

| Goal | Example path from a climb |
| --- | --- |
| Send a link to a friend | Share → Share link → phone’s share menu |
| Post a card | Share → preview the card → Story |
| Add a diagram to footage | Share → Beta → Reel → pick a clip → Instagram editor |
| Save artwork | Share → choose a card or sticker → Save |

The sheet owns the preview and the selected format. Keep existing link actions available immediately while artwork loads or if it fails. Respect the existing [climb sharing rules](../../packages/mobile/src/hooks/use-share-climb.ts), [public profile check](../../packages/mobile/src/hooks/use-profile-share-options.ts) and [playlist owner confirmation](../../packages/mobile/src/components/playlist/PlaylistShareButton.tsx). The climber decides when to post in Instagram.

## Online rendering

All six content types require a connection to create new artwork, including stickers for downloaded climbs. The backend reuses the [board renderer and recap data](../web/og-climb.md) to produce portrait cards and transparent PNGs. The phone sends the selected item, format and relevant settings, such as the board angle or recap period, time zone and board filter.

The backend checks access, calculates the visible results and returns the artwork. For a private crew recap, use the same eligible activity for counts and charts, and check avatar visibility separately. Keep private artwork out of public link previews and shared caches.

For example, a climber chooses Visual on a 40° climb. The backend draws that climb at 40°. The phone previews the sticker and passes it and the selected video to Instagram as separate layers. The video stays on the phone until the climber shares it with Instagram.

## Deployment

Deploy the GraphQL fields before the native release. The app retries session and Logbook reads without artwork fields on an older server. The website, recorded session fixtures and binaries without the native module keep their existing sharing actions.

Build new iOS and Android binaries to include the Expo module, editor discovery and Photos permissions. The public Meta app ID defaults to the existing Boardsesh app and can be overridden with `EXPO_PUBLIC_INSTAGRAM_APP_ID`. Direct Stories omit the wordmark. Reels, copied Beta stickers and saved images include it. The sheet is localized in the six app languages. Exported labels use English, matching existing recap artwork.

The phone requests a fresh image before each handoff, including after picking a video. Image and clip files stay in app cache only for handoff. On Android the receiving editor can open them while Boardsesh is backgrounded and for 60 seconds after it returns. The picker cleanup only targets its temporary copies.

## Release checks

- On an iPhone and an Android phone, verify that the configured Meta app ID opens each Instagram editor. Check that a sticker moves independently of the climber’s video. Opening the editor must never post automatically.
- For all six content types, compare the card and both stickers with the selected item. Check the climb angle, board holds, grade format and recap period where relevant.
- Save a card and each sticker style. Copy a Beta sticker and paste it over a clip in an editor with PNG paste support. Check that the Boardsesh name is legible and the PNGs retain transparency over light and dark footage.
- Check a private crew recap with a hidden participant. Verify the totals, silhouette and absence of names. Revoke access and confirm that the former participant cannot create another export.
- Try sharing offline. Keep available link actions usable and let the climber retry artwork generation after reconnecting.

## Deferred

The tappable “Open in Boardsesh” attribution is a separate partner request.
