# Beta videos posted to Boardsesh

Climbers post a video of a climb, and whoever may see that climb watches it in the app. It all starts
**off**. The app has the screens for it: [the upload queue](#how-the-phone-keeps-an-upload-going) (#9072),
[posting](#posting-a-video-from-a-climb) (#9073), [watching](#watching-a-video) (#9074) and
[reports, blocks and the rules](#reports-blocks-and-the-rules) (#9077). Who gets them is up to the
[switches](#switches).

The server still answers the pilot that came first. A clip in the pilot belongs to its uploader, who is the
only one who can watch it. Uploading never logs a tick, publishes a beta link or adds a clip to a feed.
Builds from before #9074 have its screens, under **Add beta video → Your private videos**. Newer ones do
not, so until those clips get a place of their own, their owner finds them in an older build only. They stay
with their owner: nothing publishes them.

## How the pilot works

1. GraphQL in `packages/backend` checks authentication, rollout access and climb visibility.
   Table `hosted_beta_videos` stores the owner, climb, angle, mirror setting, byte count,
   status and cleanup deadline in Postgres. Media and signed URLs stay out of Postgres.
2. The phone sends 8 MiB parts through the Worker straight to multipart R2 storage.
   The Worker checks each part's expected length. Upload grants last 24 hours.
   Sending the same post again resumes it: fresh grants, and the parts that are already there.
3. A Durable Object per video writes down every part that lands. The last one makes it
   put the file together, check the stored size and dispatch only the ID to a Queue. No other
   call is needed. An alarm retries a failed step after 15 seconds.
   Two queue consumers can run concurrently. Each job starts a Cloudflare Container
   with temporary transfer URLs, runs FFmpeg and stops the container.
4. The encoder validates the file, applies the climber's edit, strips metadata, converts HDR
   to SDR and writes the files in [What the encoder writes](#what-the-encoder-writes).
   Each attempt uses a fresh output directory.
5. GraphQL grants playback only to the owner while they can still see the climb. The player
   gets a five-minute bearer URL covering the output directory. Anyone holding that URL
   can fetch its files until expiry or removal. Never paste grants into logs, traces or tickets.

The pilot uses **one Worker** for control, transfer and playback. It has both private bucket
bindings. Upload, encoder input, encoder output and playback grants have separate signed
roles. Playback grants also have a key of their own, see [Keys](#keys). A playback request never
needs the encoder running. Separate the public delivery surface and its permissions before
introducing public sharing or a shared cache.

### What the encoder writes

| File | What it is |
|---|---|
| `master.m3u8` | HLS master with `CODECS`, `BANDWIDTH` and `AVERAGE-BANDWIDTH`. The 720 size is first, because players open the first one |
| `v360.m3u8`, `v720.m3u8`, `v1080.m3u8` and `.ts` | One playlist per size, in segments of about four seconds |
| `video-720.mp4` | The largest size up to 720, as a fast-start MP4. Always there |
| `video-1080.mp4` | The largest size, only when its short side is over 720 |
| `poster.jpg`, `poster-small.jpg` | The cover at full size, and at 400 pixels on the short side |

- Sizes are the short side: 360, 720 and 1080, never upscaled, with a long side up to 1920.
  The encoder can do portrait, landscape and square. A video on a climb has to be
  [full-screen portrait](#full-screen-portrait-only).
- Every size has a keyframe each second and a constant frame rate. Climbing is quick, so a source of
  48 fps or more keeps its smoothness on every size above 360: 50 fps stays 50, and 60, 120 and 240
  become 60. The 360 size is for a weak signal and is always 30, unless it is the only size. Slower
  sources play at 30.
- The picture is H.264 at a set quality with a ceiling, and not at a fixed bit rate. A still wall takes
  few bits and a dyno gets up to the ceiling: 900 kbit/s at 360, 3,500 at 720 and 8,000 at 1080, or
  4,500 and 9,000 at 50 and 60 fps. Sound is 128 kbit/s, and 96 at 360. The numbers are `PROFILES` in
  `infra/video/encoder/encode.py`, and [what they score](#picture-quality-and-cost) is below.
- The MP4s hold the same encoded video as the HLS segments. There is no second encode.
- A full minute at 1080 makes 53 files. Measured on camera originals, that is about 134 MiB at 30 fps
  and 165 MiB at 60 fps, and at most about 200 MiB when every second is at the ceiling. One file may be up to 96 MiB.

**The edit** goes from `begin` through the Durable Object to the encoder, in whole milliseconds
on the source's own clock: `trimStartMs`, `trimEndMs`, `muted` and `coverAtMs`. No edit means
the whole clip. A cut starts on the exact picture with its sound in step. A cut past the end
stops at the end. One shorter than a picture is encoded as 33 ms. Removing sound leaves no audio
track. A cover outside the cut uses its nearest edge. When sound starts before the first picture,
that picture is held so the sound is kept.

**The answer** is kept in the Durable Object. `status` returns `generation` and `media` (displayed
width and height of the largest size, `durationMs`, `hasAudio`) for a ready clip, and `reason`
for a failed one. Clips encoded before this existed have neither `media` nor MP4s.

| Reason | When |
|---|---|
| `too_long` | More than 61 seconds kept, or a source over 30 minutes. Up to 61 is accepted and cut at 60, because an exact cut measures a little longer |
| `too_large` | Over 250 MiB, over 4096 pixels on a side or over 8.8 megapixels |
| `unreadable` | Broken, not MP4 or MOV, not H.264 or HEVC, under 128 pixels, stretched pixels or over 480 fps. A video on a climb that isn't [full-screen portrait](#full-screen-portrait-only) |
| `no_video` | No video track, or a cut with no picture in it |
| `timeout` | Seven minutes of encoding were not enough. Another attempt would not be either |
| `internal` | Four attempts failed, or the stored upload had the wrong size |

### Full-screen portrait only

A video on a climb is 9:16, give or take 2% (#9141), so that it fills a phone held upright. A phone whose build can
crop takes 3:4, square, landscape and 9:19.5 too, and [cuts them to 9:16](#cropping-a-video) before they go up. An
older build refuses them. The server crops nothing and refuses any other shape. Pilot clips and Compare tries take any.

| Where | What happens |
|---|---|
| Every way to post in the app | `shapeProblem()` in `lib/video-post/video-shape.ts` decides, by what `cropTools()` says this build can do. It is the only place |
| Right after picking, `use-pick-video-to-post.ts` | On an older build: why, and **Pick another** |
| When a video is shared from Photos, `share-video-step.ts` | On an older build, the same words before **Which climb?**, with Compare tries and a reel link in place of the picker |
| The encoder, `require_portrait()` in `source.py` | The rule. It measures the real file |

- Both go by the size after rotation. The phone's picker reads it from its own copy of the video, on both systems, and
  fails when the file doesn't say. A size of zero is "We can't read that video", never "filmed sideways".
- The app's sum is `isFullScreenPortrait()` in `@boardsesh/video-edit`, with the 2% of the editor's layout. The
  encoder has a copy, and `hosted-beta-worker.test.ts` fails when the two differ.
- The encoder allows two pixels more on each edge. A phone sends a smaller copy of a large file, with both edges cut
  down to an even number: 1101x1920 passes in the app and arrives as 1080x1882.
- `postClimbVideo` sends `portraitOnly` with `begin`, and the Durable Object keeps it for the encoder. A pilot clip
  begins without it. So does a video that began before the Worker knew the rule: it goes on in any shape. An older
  Worker ignores the field, so the backend can be out first.
- The reason is `unreadable`, because apps from before the rule have words for that one: "We can't read this video.
  Pick another."

### Videos on a climb

`postClimbVideo` posts a video to a climb, where everyone who can open the climb may watch it. It
shares the table, the Worker and the encoder with the pilot. No app screen uses it yet. A row with
`posted_at` is a video on a climb. A row without it is a pilot clip. Only `postClimbVideo` sets
`posted_at`, and only on a row it creates, so a private clip never becomes public. The pilot screens
leave posted videos out.

1. The phone makes the id and sends the same input every time. [The board](#the-board-in-a-video) and
   [the log](#the-log-a-video-is-on) are the only fields that may differ. A lost reply, two calls at once or
   a call that died before it reached the Worker all lead to the same video. The answer has
   fresh links and the numbers of the parts that are there.
2. The server does the rest. Each minute the backend asks the Worker about posted videos that are
   not finished, and stores the status with `generation`, the `media` facts or the
   `failure_reason`. The app can stay closed.
3. An upload that misses a part after 24 hours ends as `FAILED` with `EXPIRED`. Then the Worker
   forgets it, and a late part cannot bring it back. A video whose last part just made it stays.
   Failed rows are cleared away after seven days.
4. `deleteClimbVideo` works for the owner with every switch off. An unknown id can belong to a post
   that is still on its way, so the Worker notes it as deleted and the answer is true. When the
   Worker is out of reach the answer is `CLIMB_VIDEO_BUSY`, and the phone asks again.
   A deleted id answers `REMOVED` for good, because the Worker remembers it after the row is gone.

| Code | When |
|---|---|
| `CLIMB_VIDEO_UNAVAILABLE` | Posting is off for this climber, or they cannot open this climb |
| `CLIMB_VIDEO_RULES` | A new video, and the climber has not agreed to the [rules](#the-rules) that count now. The same request works once they have |
| `CLIMB_VIDEO_LIMIT` | One of the [limits](#limits) |
| `CLIMB_VIDEO_SIZE` | From `setClimbVideoBoard`: the climb doesn't fit on that size, or its layout doesn't come in it |
| `CLIMB_VIDEO_LOG` | From `setClimbVideoLog`: this is no log of theirs on this climb. From `setContentAudience`: the log of this video isn't here |
| `CLIMB_VIDEO_SLOT_TAKEN` | The climber already has a [video on this climb](#one-video-on-a-climb). The same request works once they delete that one |
| `CLIMB_VIDEO_ID_REUSED` | The id belongs to another account, other input or a pilot clip. The answer does not say which |
| `CLIMB_VIDEO_BUSY` | The Worker did not answer. The same request can work in a moment |
| `CLIMB_VIDEO_POSTING_STOPPED` | An admin stopped this climber posting, see [video-moderation.md](../product/video-moderation.md#for-admins) |

`climbVideoAccess` tells the app whether the climber can post and watch, which is what the
[switches](#switches) say. `canWatch` also needs the playback key, so `canWatch: false` with the watching
switch on means that Railway has no good `HOSTED_BETA_PLAYBACK_KEY`. `postingStopped` is true when an
admin stopped the climber, and then `canPost` is false. `rulesAccepted` says whether they agreed to the
rules that count now, and `canPost` can be true before that.

A phone can send one part twice at once. The Durable Object counts the copies and gives each a
part number of its own. It writes down the first that lands and names only that one when it
completes the upload, so R2 drops the others. Part numbers in R2 therefore have gaps and are not the
numbers the phone uses. If R2 ever says that a part it stored is gone (error 10025), the Durable
Object forgets which parts it has, and the next `postClimbVideo` asks the phone for all of them.

### The board in a video

A video can say on which board it was filmed (`hosted_beta_videos.board_id`, #9142).

- **Posting.** `boardUuid` in the input of `postClimbVideo`. The board needs the climb's type and layout, and
  the climber has to be able to use it. Anything else is saved as no board, and never refuses the video.
- **It is not a part of which video this is.** The same input with another board, or with none, still resumes
  the upload, and keeps the board of the first request. `setClimbVideoBoard` changes it, for older videos too.
- **Who sees the name.** `climbVideoBoardShownCondition` and `climbVideoBoardVisibleCondition` in
  `packages/db/src/queries/climb-video-boards.ts` decide on every read. The table below has the rules. For
  whoever may not know, `board` is null: no name, no uuid and no gym. The app then shows the type of board, which
  the climb gives away already.
- **Which boards to pick from.** `climbVideoBoards` lists those that fit the climb, says for each who gets to see
  its name, and names the one it was logged on. That is the board of the log in `tickUuid`
  (`boardsesh_ticks.board_id`), however old the log is. Without a log, or when that log has no board or one that
  doesn't fit or that the climber may not use any more, it is the board of their newest log here of the past week.
  A log of somebody else counts as no log. Few imported logs have a board, and few logs from before July 2026. The log is one row by the unique
  index `boardsesh_ticks_uuid_unique`. A video that starts from a log names that board or none: the app never fills
  in the session's or the active board there. It sends the log that is chosen on the Post
  screen as `tickUuid`, and none for a new log. A board the climber picked stays when they change the log.
  The list has their own boards, those they follow, opened or pinned, and those of the last 50 sessions they joined.
  An unlisted board is not in it for a session alone, because its link may never have been theirs. One of a size that
  the climb doesn't fit on is left out (`board_climbs.compatible_size_ids`). The list stops at 50, but never leaves
  out the board they logged it on or one in `alsoBoardUuids`. Change board names the current board there. When that is
  on their video of this climb, it is in the list whatever its size, as long as they can open it. Each board says its size (`wallSize`), so
  the app can group them.
- **When a board goes.** A deleted one is never shown, and the column empties if its row ever goes. A merge moves
  the videos to the board that stays ([board merges](../boards/board-merge-tombstones.md)).

| The board | Other climbers see |
|---|---|
| Has a public, listed gym. Nobody has to have claimed it | Its name and the gym |
| Has no gym, or a private or unlisted one | The type |
| Hides its location, or shows it to fewer people than everyone | The type |
| Is unlisted, for followers or by invitation | Its name and the gym for climbers with access, the type for the rest |
| Is one the viewer can't open, such as a private Spraywall | The type |
| Belongs to somebody else, and the climber is anonymous on boards they don't own | The type |

Its climber sees the name of a board they can still open. `seenBy` tells them, and nobody else, who sees it too:

| `seenBy` | The board | The app says | In the list of boards |
|---|---|---|---|
| `EVERYONE` | Shows, and is public | Nothing | "Everyone sees it" |
| `WITH_ACCESS` | Shows, but is unlisted, for followers or by invitation | "Climbers without access only see Kilter Board" | "Climbers with access" |
| `NOBODY` | Has one of the reasons above to stay hidden from everybody | "Climbers only see Kilter Board" | "Only you" |

Every board in the list says who sees it before the tap, because a tap in **Change board** saves it. While the server
has not answered, a board that the phone alone knows of can say "Maybe everyone".

A climber can lose access to a board that others still see on their video. Then `board` is null for them and
`namesLostBoard` is true. The app says so without the name, and "Don't show a board" in Change board takes it
off. The app always sends that choice, also when it thinks there is no board. The admins' queue follows the same
rules as any other viewer.

### The size of the wall, without a board

A climber who has no board saved, or doesn't know which one it was, can say how big the wall was
(`hosted_beta_videos.size_id`). The climb already has the type, the layout and the angle, so the size is all that is
missing. The code is `packages/backend/src/graphql/resolvers/climb-videos/wall-sizes.ts`.

- **A board or a size, never both.** The size of a hidden board would say something about that board. The check
  `hosted_beta_videos_board_or_size_check` holds it for whoever writes the row, and a read says no size next to a board.
- **Posting.** `wallSizeId` in the input of `postClimbVideo`. Like the board, one that doesn't fit is saved as none and
  never refuses the video, and it is no part of which video this is. Together with `boardUuid` it is an error.
- **Changing it.** `setClimbVideoBoard` with `wallSizeId` takes the board off, and with `boardUuid` takes the size off.
  With neither both go: that is "Don't show a board", also from an app that knows no sizes. Here a size that doesn't
  fit is `CLIMB_VIDEO_SIZE`, and the video stays as it was.
- **What fits.** The sizes that the catalogue has for the layout of the climb, and of those the ones in
  `compatible_size_ids`. A climb without those was never measured, and fits on all of them.
- **What to pick from.** `wallSizes` of `climbVideoBoards`: first the sizes they have the most logs on, counted on the
  boards in the list, then those of their other boards, the last used first, then the rest. It is there for a climber
  without boards. It is null on a Spraywall, where the layout is the wall, and on a layout with one size. The app must
  never pick one for them: only `loggedOnUuid` is a suggestion.
- **Who sees it.** Everybody who may watch the video, as `wallSize`, because it names no gym and no wall. It is null for
  a climber who can't open the climb of their own video any more, as the name of that climb is.
- **What it is called.** `shortSizeLabels()` in `@boardsesh/board-config`: the name that board cards have, such as
  "Full Wall", with the kit only where two sizes of the layout read the same ("10×12 · Full Ride"). Its test prints the
  whole catalogue. The setup pickers in the app keep the longer `setupSizeLabel()`. The names aren't translated. An app
  that wants that can go by the id.

**In the app** the sizes are in the same sheet as their boards (`BoardOptions.tsx`): **Your boards**, **Another wall**
and **Don't show a board**, one row each, and a tap is the answer. **Don't show a board** is last, or first when the sheet is for
several sends and has their stills on top. Without sizes there is no **Another wall**. A size
and **Don't show a board** say nothing about who sees them. When a server refuses the size of a post, the app remembers
that, offers no sizes, and one that was picked is an open question again. The posting details, **Change board** and the names on the video show it as
"Kilter Homewall · 10×12" (`sizedWall()`), with no gym to open. A screen reader says "10 by 12" (`spokenSize()`).

1. It shows the `wallSize` in the server's answer, never the size that was tapped. One that doesn't fit is dropped when the
   video is posted, without an error.
2. The size on a video can be missing from `wallSizes`, when the climb has changed since. Sending it again is
   `CLIMB_VIDEO_SIZE`. So the current size, or the current board, has a row on top when it isn't in the list. Picking
   that row sends nothing, and it is gone once they picked another one.
3. The app never picks a size. One they picked before posting stays when they change the log, and goes when the new list
   is without it.
4. On `CLIMB_VIDEO_SIZE` the sheet stays open, says so and asks for the list again.
5. A server from before sizes refuses the fields. `askForVideos` asks again without them and remembers that for 15
   minutes, so there is no **Another wall**. A post drops `wallSizeId` and still goes up on its log.

**What doesn't touch it.** A merge of two boards moves videos with a board, and those have no size. When the row of a
board goes, its videos end up with neither. The export of a climber's data has neither the board nor the size, and
the public snapshots and the partner API have no videos. The size goes with the video when that is deleted, also
with the account.

**What `climbVideoBoards` costs.** The boards they opened come by `user_board_activity_user_idx` and
`user_boards_uuid_idx`, those of sessions by `board_session_participants_user_idx`, `board_sessions_pkey` and
`user_boards_pkey`. Whether a named board is on their video comes by `hosted_beta_videos_owner_idx`. The logs per board are counted from `boardsesh_ticks_board_user_idx` alone, and only for a climber
with boards of more than one size. On the replica (31 December 2026), for the climbers with the most rows: 220 pages and
9 ms for 56 opened boards, 371 pages and 32 ms for sessions, 151 pages and 1 ms for 1,285 logs. All sessions instead of
the last 50 took 1,091 pages, which is why there is a limit. A size on a video costs no query to read.

### The log a video is on

Every video on a climb belongs in the logbook of its climber (`hosted_beta_videos.tick_uuid`, #9295). The code is
`packages/backend/src/services/hosted-beta/logs.ts`.

**A video is on a log** when the log it names is there and is of the same climber
(`climbVideoOnLogCondition` in `packages/db/src/queries/climb-video-logs.ts`). There is no foreign key, because a
video can be here before its log. That the log is also of the same climb is checked when a video goes on a log that is
here. A log that comes later can turn out to be of another climb or board. The cleanup job moves it to a fitting log or detaches it. This never changes who can read a log.

| When | What happens |
|---|---|
| `postClimbVideo` with `tickUuid` | It goes on that log, also when the log isn't here yet. With no log specified the server looks for one that fits |
| The log it names is no log of theirs on this climb | The log that fits best, and otherwise none. It is never refused for this |
| `setClimbVideoLog(videoId, tickUuid)` | The climber puts it on another log of theirs on this climb. Anything else is `CLIMB_VIDEO_LOG` |
| `deleteTick(uuid)` | Its videos stay up, on no log |
| `deleteTick(uuid, withVideos: true)` | Its videos are deleted with it, the way `deleteClimbVideo` does. When the Worker is out of reach, the cleanup job goes on. For a log that never got here the answer is `TICK_NOT_FOUND`, as always, and the climber's videos that name it go all the same |
| Every minute, in the cleanup job | A video of the past 30 days on no log gets one that fits. A video whose log went another way than through `deleteTick` gets another one, or none |

- **What fits:** a log of the same climber on the same climb, also under the uuid of a climb it was
  merged with (`board_climb_aliases`). First those at the same angle and the same way round, then sends, then the
  newest. When Aurora gave us one send twice, only [the one the logbook shows](../data/ascents-and-attempts.md).
- **A video whose log is there, for the same climb, is never moved by the server**, so it can't go back and forth.
- **It is not a part of which video this is.** The same input with another log, or with none, still resumes the
  upload and keeps the log of the first request.
- **`ClimbVideo.logUuid`** is returned only when the viewer can read the log and may know its author. It is null for a missing, private or anonymous log. The queue of the admins leaves it out.
- **What the cleanup job costs.** It looks at the 1,000 videos around a random id, so a minute costs the same however
  many there are: 7 to 15 ms with 20,000 and with 60,000 made-up videos. At most 50 get a log in one minute.
- **Deleting an account and [merging boards](../boards/board-merge-tombstones.md)** need nothing for this. The first
  deletes the videos too, and the second doesn't change the climb.

#### Public beta and private logs

In public mode every published beta video on a public climb is public, including older posts and external
links from private accounts. This includes an earlier Only me choice and a video waiting for its log to
sync. Hosted posting had not shipped to customers when this policy was chosen. There is no per-row
consent migration. Access to the climb and wall, moderation, reports, blocks, the watching switch and
approval by a person filmed by a friend still apply. Private originals, drafts, unfinished uploads and
pilot clips stay private.

The log keeps its audience. Posting, changing a video's log and automatic matching never publish a log.
The video gets no log ID, log comments or likes from a log the viewer cannot read. External links omit
the log ID, board and angle copied from a restricted log. Only the author can change the log audience,
using the log controls. In public mode `contentAudience(beta)` reports Public. Older players interpret
`canEdit: false` on their own hosted post as a missing log and poll every ten seconds, so the server
returns `canEdit: true` to the signed-in owner of that post. This compatibility value grants no write
permission. `setContentAudience(beta)` refuses changes before resolving the linked log. Existing
audience rows remain available for rollback.

#### Enabling public beta

The server does not enforce the order below. Check every backend instance before proceeding. A direct
switch to `public` opens all published posts at once. Mixed settings give inconsistent reads and posting
requirements. An invalid value, including a blank, logs an error once per process and uses `notice`.

Review historical external links, including links detached from deleted logs. If they still carry a board,
the public view hides the board and angle and excludes them from inferred session matches. An angle
without a board is indistinguishable from an angle the author supplied directly.

1. Deploy the new input fields and rules before updating clients. Leave `BOARDSESH_PUBLIC_BETA` unset
   to keep the earlier video audience checks. Verify the watching switch for signed-out users independently.
2. Ship the public posting notice on web and native, including supported native backports. Set
   `BOARDSESH_PUBLIC_BETA=notice` on all backend instances. Reads keep the earlier audience. New uploads,
   retries and explicit link attachments require `confirmPublicBeta: true`. Without it, the server returns
   `PUBLIC_BETA_CONFIRMATION_REQUIRED`. An older `saveTick` still saves the log and skips its unconfirmed
   `videoUrl` without fetching it. An unconfirmed queued video needs a fresh decision by its author.
3. Notify affected authors before opening older posts, including external links and private accounts.
   Explain when a tagged board or gym name can appear on a public video and how to remove the tag.
   Give them time to remove posts or contact legal@boardsesh.com for help. Include any videos published
   during the transition and allow outstanding signed upload links to expire. Verify completed removals,
   test anonymous and blocked reads, then obtain release approval. The in-app notice alone cannot reach
   every author.
4. Set `BOARDSESH_PUBLIC_BETA=public` consistently. Refresh recent beta links and invalidate cached climb
   pages. Check signed-out playback, blocked accounts, restricted walls and a video on an Only me log.
5. To roll back use `notice` and refresh those caches again. Issued playback URLs may work until they expire
   (up to two hours). Saved copies cannot be recalled.

### A video for a friend

Somebody films a friend, uploads the video, and the friend decides whether it goes up. The columns, the notices and
the rules for who sees it are there. Nothing writes them yet.

| Column of `hosted_beta_videos` | What it says |
|---|---|
| `user_id` | Whoever filmed it, until the friend says yes. From then on the friend |
| `awaiting_since` | Set while the video waits for a yes. **This alone keeps it from everybody else** |
| `for_user_id` | Whose yes it waits for. Null once that account is gone, and the video stays hidden |
| `filmed_by_id` | Who filmed it, from the yes on |

- **While it waits**, whoever filmed it finds it in their own lists. The friend can watch it by its id
  (`climbVideo`, `climbVideoPlayback`, `climbVideoPlaybacks`) and finds it on no list: that is
  `climbVideoOfferedCondition`. It asks the same of the climb and the wall as `climbVideoWatchableCondition`, and a
  block, a report by the friend or a take-down ends it. They don't have to follow each other any more.
- **It has no likes and no comments yet**, for either of the two, and it goes on no log of whoever filmed it: the
  cleanup job passes it by, and `setClimbVideoLog` is `CLIMB_VIDEO_LOG`.
- **It isn't on the wall yet**: `removeClimbVideoFromWall` tells the owner of a Spraywall that there is no such video.
- **Three notices**, `climb_video_for_you`, `climb_video_approved` and `climb_video_not_approved`. They name the other
  of the two as the actor. The first shows only while the video waits and the friend may watch it, the other two until
  one of them blocks the other (`requestNoticeCondition` in `shared/notification-feed-types.ts`).

`climb-video-for-friend-viewers.test.ts` holds who sees what.

### Switches

Videos on a climb have two PostHog flags and one environment variable above them. Everything is off until
somebody turns it on, and off again when there is no answer.

| Switch | Decides |
|---|---|
| `HOSTED_BETA_ENABLED` | All of them, for everybody, and the pilot too. Anything but `true` is off, whatever the flags say |
| `climb-video-posting` | Who can post. Asked on every `postClimbVideo`, also for a video that is halfway |
| `climb-video-watching` | Who can watch, and read and write [comments](../product/video-comments.md). Asked on every list, for every playback link, for every like and comment, and for notices about comments |

The backend asks two questions (`packages/backend/src/services/hosted-beta/switches.ts`):

1. **Is it on for everyone?** One answer for the whole service, about a fixed id. That id is the last one a
   rollout reaches, past 99.999%, so 50% or 99% is never "everyone".
2. If not, **is it on for this account?** That is how testers get in, by their `users.id`.

- **Signed out, only the first question counts.** Somebody without an account can watch when the watching
  flag is at 100% without conditions, and never before. Private spray walls stay closed to them. The table below covers published beta after rollout. Nobody posts without an account.
- **www says how many.** `publicClimbRelatedContent` gives `hostedVideoCount`: the videos on the climb, at every
  angle, that somebody who is signed out may watch (`climbVideoWatchableCondition(null)`, so hidden climbs and taken-down videos are excluded). It is 0 until the watching flag is on for
  everyone, as it is for them, and 0 on a spray wall, which www never shows. Only the number, never a link: the
  climb page's "Watch the videos" fetches the list (the newest 50) and the links in the browser after a press
  ([public-page-design.md](../web/public-page-design.md#what-the-app-module-sells)), and `/video?id=` plays one
  video the same way.
- **A climb page with no videos is kept for 30 days.** Cloudflare keeps a climb page that has no beta links and a count
  of 0 for 30 days ([cloudflare.md](cloudflare.md#public-catalogue-climb-html)). A page with videos is never kept. So the
  backend asks www to refresh the page of the video's climb (`notifyClimbRevalidated` in
  `services/hosted-beta/climb-pages.ts`) when a video goes live, is deleted, is hidden by a report, is taken down or put
  back in the queue, goes onto another log, or gets another audience (`setContentAudience` on the video or its log,
  `updateTick`). That runs after the write is committed, in the background: it never fails or slows the write. It is
  skipped only while watching is off for everyone, because the count is 0 then. While PostHog doesn't answer it runs
  anyway: skipping it could leave a first video hidden behind a cached 0 for 30 days. The count is read on the primary,
  so a replica that is behind can't hand www the old number right after the commit.
  Only a count that goes up from 0 needs the refresh. Deleting, hiding and taking down refresh too: that does no harm,
  and the page shows the lower number at once.
  An audience is changed inside the writer's transaction, often a plain `db.transaction` that can't be followed to its
  end. The backend first looks for videos on that transaction, so a log without a video costs one indexed read and
  nothing else. With a video, one read on another connection waits for the owner's row, which the writer holds until
  it commits, for at most 5 seconds (`lock_timeout`). After that it gives up without a refresh and logs
  `[HostedBeta] Climb pages not refreshed`. One such wait per transaction, and one refresh per climb, also when both
  logs of one send change.
  During the notice period a change to an entire account or a late log can leave a cached zero for
  up to 30 days. Refresh cached pages when switching to public beta.
- **While PostHog doesn't answer, www gets no count.** When the watching flag can't be read (no answer, or an
  unusable `POSTHOG_HOST`), `hostedVideoStatus` is `unavailable`, not a count of 0, and www doesn't keep the page.
  Otherwise every climb page rendered during the outage would keep 0 for 30 days, and nothing would refresh them when
  PostHog is back. The minute that the last answer is carried over still counts as an answer.
- An answer is kept for up to a minute, per question and per backend process. So **a flag that is turned off is
  off everywhere within a minute**.
- When PostHog doesn't answer, "on for everyone" holds for one more minute and is off after that. Testers are
  off within the minute. Videos come back by themselves with PostHog.
- `FEATURE_FLAG_OVERRIDES` on the backend goes before PostHog. `climb-video-posting=false` stops posting and
  `climb-video-watching=false` stops watching, for everybody, comments included. Without `=false` the name opens it for everybody,
  signed out too. A change needs a restart of the backend, not new code.
- At 100% a condition that leaves somebody out does nothing, because the first question is yes for everybody. Stop
  one climber posting with [`setClimbVideoPosting`](../product/video-moderation.md#for-admins).

**These never ask for a switch**, so they work with everything off: `deleteClimbVideo`, `reportClimbVideo`,
`appealClimbVideo`, `removeClimbVideoFromWall`, `removeCommentFromClimbVideo`, `setClimbVideoBoard`, `setClimbVideoLog`, the admins' queue and its links,
`acceptClimbVideoRules`, the switch for [what a climber watched](#what-a-climber-watched) and clearing it, deleting
an account and the cleanup job. With watching off, climbers don't see their own videos in a list
either. They can still delete the ones their phone knows, or delete their account. For any other the rules on www
say to [write to us](#somebody-asks-us-to-delete-a-video).

A phone can't tell a switch that is off from any other `CLIMB_VIDEO_UNAVAILABLE`.

### The rules

Before a first video, or a first comment on one, a climber agrees to the rules on
[www.boardsesh.com/video-rules](https://www.boardsesh.com/video-rules). Google Play wants that before anybody
can post.

- `CLIMB_VIDEO_RULES_VERSION` in `packages/shared-schema/src/climb-video-rules.ts` is the version that counts.
  The app sends that number and the version of its bundled text with `acceptClimbVideoRules`.
  Both must match. Echoing version 4 without `displayedVersion` or showing an earlier text fails
  with `CLIMB_VIDEO_RULES` and records no acceptance. A rules receipt never
  proves that the climber saw the public sharing notice or approved a particular video.
- `climb_video_rules_acceptances` keeps the account, the version and the time. Agreeing twice keeps the first
  time. The rows go with the account.
- **To change the rules**, change the text in all languages. Raise the version in the same change when climbers
  have to agree to something new, and everybody is asked again before their next video. A better word doesn't
  need that. Ship the matching bundle so it can send the new text version in `displayedVersion`.
  If the server needs a newer version, the app asks for an update and disables Agree.
- Version 2, of 25 December 2026, added comments.
- Version 3, of 28 December 2026, says that climbers who can watch a video can share it next to one of their own
  ([Compare tries](../product/compare-tries.md#sharing)). Someone who posted under an older version agrees to that
  only when they post or comment again.
- A comment on a log with a video asks for them too, but only in an app that can show them: it sends
  `canShowVideoRules` with `addComment`. 2.9.1 and older and www don't, and their comments on such a log go up without
  the rules, also under the video. [What that leaves refused](../product/video-comments.md#who-may-read-and-write).
- Version 4 explains that posted beta is public even on private accounts. Both `notice` and `public` require
  explicit confirmation for each upload request in addition to accepting the rules.

### Limits

Per account. The numbers are in `packages/backend/src/graphql/resolvers/climb-videos/mutations.ts`.

| Limit | Why |
|---|---|
| One video on a climb, see [below](#one-video-on-a-climb) | Storage and encoding. Failed and deleted ones don't count |
| 200 videos in total | Storage. Failed and deleted ones don't count |
| 20 started in 24 hours | More than a long day of climbing. Failed and deleted ones don't count |
| 40 tries to start one, from midnight to midnight UTC | Whatever became of them, because each can use the encoder that everybody shares |

40 is twice the 20 that may stay, so every video of a full day can be redone once. What it can cost, with two
encoders running side by side:

- 40 minutes of 4K, at 107 seconds each in CI, hold up everybody else for about 36 minutes.
- 40 clips that each run into the seven-minute limit hold them up for just under three hours. A clip that
  crashes the encoder is tried four times, so on purpose it can be more. Stop that climber posting, or posting
  as a whole.

Lower the number when the oldest message in the encode queue is regularly older than 30 minutes and it is one
climber's doing.

#### One video on a climb

Always on, for every app that posts. A climber has one video on a climb, whatever the angle and whichever way
round. The first one that comes in takes the place, also while it is still uploading, and another one is refused
with `CLIMB_VIDEO_SLOT_TAKEN`. Nothing replaces a video by itself.

- The place is free again when the climber deletes the video, or when it fails. One that we took down keeps
  the place until it is deleted.
- Asking again with the id of a video that is there carries on with that video.
- A post that is refused for this counts as one of the 40 tries.
- Videos from before this rule stay, also several on one climb. A new one is taken once they are all gone.
- Pilot clips don't count, and the pilot doesn't ask.
- The place goes by the uuid of the climb. When two climbs were merged, both uuids still have a place.
- The app says "You already have a video here", because a video from Photos or Beta Videos need not be a send. A post
  on the same climb waits until the phone has let go of the one that was just stopped. An app from before 26 December
  2026 doesn't know the code. It takes the refusal for a lost connection, tries again for about two minutes and then
  says that the connection kept dropping. Only testers could post back then.

### Watching videos on a climb

| Query | Gives |
|---|---|
| `climbVideos` | The videos on a climb |
| `userVideos` | Those of one climber |
| `climbVideo(id)` | One, as the lists give it, for opening it from a notice or a link |
| `climbVideoPlayback(id)` | The links to one |
| `climbVideoPlaybacks(ids)` | The links to at most 10, for a [player that swipes](../product/video-swiping.md#the-next-video-loads-before-the-swipe) |
| `climbVideoFeed` | Videos on many climbs of one type of board, in [an order for this viewer](../product/video-feed.md). Fresh beta on Home and its player use it |
| `climbVideoCounts` | How many videos by others there are on each of at most 20 climbs, with [what is new](../product/video-feed.md#new-videos-on-a-set-of-climbs) |
| `crewVideoRings` | Climbers they follow who posted in the last 14 days, [with their videos](../product/video-feed.md#crew-rings) |

With the watching switch off, the lists and the feed are empty, the counts are zero, `climbVideo` is null and there are no links. Beta links,
`betaLinks` and the pilot screens are not affected.

**A link and a video of the same send** (#9364). `ClimbVideo.linksElsewhere` has the Instagram and TikTok links a video
stands in for (`links.ts`). A link folds when it is by the climber of the video, on the same board type and climb,
this viewer gets it from `betaLinks` too, and one of these is true:

1. It is on a log of that climber. This is the only way for a TikTok link.
2. It is an Instagram link, their profile has an Instagram account, and the post is from that account. Capitals don't
   matter.

Any other link keeps its card: anybody can add somebody else's reel, and two cards for one send are better than
hiding that. So a reel without a log, by a climber with no Instagram account on their profile, has its own card.
A post that we already know is gone is left out here too (`link-meta.ts`). Only the answers `betaLinks` got earlier
count: a list of videos never asks Instagram or TikTok, and a post nobody asked about is there. The list is empty when
the video is not live or is taken down, also for its climber. Only the lists, the feed and `climbVideo` look the
links up: a mutation and `logExtras` give an empty list. `betaLinks` still gives every link: www, a phone that has no
video player and an older version of the app have no video to show instead. Nothing is stored or deleted, so the
link has its card back when the video goes.

**Which log a new link goes on** (`attachBetaLink`, `beta-link-log.ts`). The app names the log when the link is added
from a log. If that log can't take it (an attempt, one
that has a link, one the server doesn't have yet), the app adds it to the climb instead. `isOwnVideo` says that the
link is of the climber's own video. The app sends it from "Already posted a reel?", from the menu of their own log and for a shared video that they put on a log. Such a link without a log goes on their
only send of the climb, at any angle. With several sends, or none, it stays off every log. "Add beta video" on a climb
doesn't send it, because that can be anybody's reel: without `isOwnVideo` and without a log, a link never goes on one.
It also stays off when their only send has a link already or the send is for followers or "Only me". Explicitly attaching a link leaves the log audience unchanged.

One condition decides who may watch, for all six: `climbVideoWatchableCondition`
in `packages/db/src/queries/climb-videos.ts`. Every new way to a video has to ask it.

| Video | Who may watch |
|---|---|
| Published on a public climb, including a private account or a restricted log | Everyone, subject to the rules below. [The log keeps its audience](#public-beta-and-private-logs) |
| On a private spray wall | People who can see the wall. That goes for the climber too: after losing the wall they still find the video in their list, without the name, the layout and the grade of the climb, to delete it |
| On a climb that is hidden, unlisted, a draft or withdrawn | Its climber. On a spray wall, drafts are shared with everyone who can see the wall |
| Being checked or taken down (`hidden_at`) | Its climber. Admins see it in their queue only |
| Reported by the viewer | Everyone else as above. Never again the climber who reported it |
| Unfinished or failed | Nobody. Its climber sees the row |
| [Waiting for a friend's yes](#a-video-for-a-friend) | Whoever filmed it. The friend by its id alone, through `climbVideoOfferedCondition` |
| A pilot clip (no `posted_at`), or the account is gone | Nobody, through these queries |

- Each check runs when the list or the link is asked for. A change of the climb, the wall, the account
  or a follower counts from then on. **Links that are out keep working until they end**, at most two
  hours, except after a delete or a take-down.
- `climbVideoPlayback` gives the same `CLIMB_VIDEO_UNAVAILABLE` for a video that is private, one that
  failed and one that never was. `climbVideo` is null and `climbVideoPlaybacks` leaves the video out, for the same
  reasons and also without saying which. An id that is no video id counts as one that never was. More than 10 ids
  is an error, before anything is looked up.
- A climber gets their own video from `climbVideo` in every state, also failed or taken down, as in the lists.
- `layoutId` on a video is the climb's, so the app can open the climb from a profile without having that board on
  the phone. For a Spraywall it is the wall. It is null when the viewer can't open the climb, like the name.
- A list is one database query, likes included, one more for the boards when a video in it has one, one for the logs when a video in it names one, one for the links they stand in for, and one for the comments when those are on. The backend signs the
  links itself, so no list and no link waits for the Worker. Links to ten videos are one query too.
- The two lists and `climbVideo` together answer 300 times a minute. `climbVideoPlayback` and
  `climbVideoPlaybacks` together answer 120 times, and ten videos in one request count once. That is per account, or per
  IP address for somebody who is signed out, so all signed-out phones at one gym can share it. It keeps
  the database free. It doesn't stop somebody from collecting videos that are public anyway: the signature is for all
  files of one video, so the link to a cover opens the video too.

**Links** last one to two hours. They end on a whole hour, so within the hour everyone gets the same
link and a phone loads each cover once. The Worker lets that one phone keep covers for an hour
(`private, max-age=3600`), so a cover it has seen can stay on its screen that long after a delete.
It never lets anyone keep footage. `mp4Url` is `video-1080.mp4` when the short side is over 720, else
`video-720.mp4`.

**Taking a video down** is `hidden_at` in the table plus the Worker action `hide`. Both are needed: the
row stops new links and the Worker, which checks on every file, stops the ones that are out. `show`
undoes it, and the files stay. The backend tells the Worker right after a report or a decision. When the
Worker is out of reach, or older than these actions, the cleanup job tries every minute until it has
confirmed, which is what `worker_confirmed` says. The links of the climber and of the admins' queue to a
hidden video have the role `review` instead of `play`, which works while it is hidden. Who can hide a
video, and what follows, is in [video-moderation.md](../product/video-moderation.md).

The camera sign in the logbook and the **Beta videos** filter for climbs count beta links, not these
videos.

### Another log for a video

**Change log** in the ⋯ menu of their own live video opens the same list without **New log** (`use-change-log.tsx`).
`setClimbVideoLog` moves the video. Likes and comments appear together only to viewers who can open both.
The app retains its warning for a server still using log-based video visibility. A local saved attempt moves
with its post and keeps its `postId`.

Deleting a log keeps its published videos. The server puts them on another log when one fits, and
otherwise they are on none. The phone asks how many there are (`videosOnLogs()`, 1.5 seconds at most) before it asks
"Delete?". It only does that for a climber who can watch videos and has posted any (`useVideosOnLogs()`, which finds
that out when the logbook opens), so nobody else waits. Only when the dialog said that the videos go too does
`deleteTick` get `withVideos: true`, and only for the logs it counted videos on. Without a signal, or from an older
server, the dialog says nothing about videos and none go. All ways to delete a log use `askToDeleteLogs()`.

### Likes on a video

A like is a vote on the social entity `climb_video`, whose `entityId` is the id of the video in lower case.
The app sends it with the same `vote` mutation as a like on a log: once to like, again to take it back. What a climber
sees and taps is in [video-swiping.md](../product/video-swiping.md#likes).

- **Who.** Whoever may watch the video, with the watching switch on for them. Its own climber too, but not while it
  is hidden or taken down. A video that isn't ready takes no likes. Everybody else gets "Content not available".
- **Only up.** `value: -1` is refused.
- **One with the log.** A like on the log or on another video there is the same like
  ([one conversation](../product/video-comments.md#one-conversation-with-the-log)).
- **`ClimbVideo.likeCount` and `viewerLiked`** come with every list. The count is
  everyone's, also of climbers the viewer blocked, like [every other count](../product/blocking.md#not-covered-on-purpose).
- **The notice** is `vote_on_climb_video`, to the climber who posted. It is in the app only, and nothing sends it as a
  push. The inbox groups it per video, and it carries the climb and the board type. A tap opens the
  video, or the climb when it can't be watched. An older app without words for it shows its general line and opens
  the climb. Nobody hears about their own like, or across a block, and a climber can
  [switch these off](../product/video-comments.md#what-a-climber-can-switch-off).
- **Taking a like back** takes it out of the inbox and the number on the bell. The row stays, so liking again, however
  much later, brings the old one back as it was and writes no second one. One that was read stays read.
- **Comments** use the same entity. They have [a page of their own](../product/video-comments.md).

In public mode, deleting a video transfers its likes, comments and notices to the attached log only when
both the video and log are publicly readable and the log may identify the climber. Otherwise `forgetVideo`
removes the video's conversation and leaves the log's own conversation intact. Earlier modes retain the
shared log audience. No foreign key links these rows to the video, so every deletion path must clean them up.
A like holds the video's row until it is written, so none can land after that. The code is
`likes.ts` and `thread-likes.ts` in `packages/backend/src/services/hosted-beta`.

### What a climber watched

`climb_video_watches` has one row per climber and video, so the feed can show what they haven't seen. It is
updated and never a log. Nobody but the climber gets to see it, and no count of plays is made from it.

| What | When it is kept |
|---|---|
| First and last time they watched it | Always, until they turn it off |
| Furthest point, time watched, replays, slow motion, opened the climb, put it on the board | Only after an explicit Allow to analytics on their account, for what they watch after it. A "No thanks" clears it |

- **`saveClimbVideoWatches`** takes up to 50 looks and always answers true. What this climber may not watch
  (`climbVideoWatchableCondition`), their own videos, ids that don't exist and entries that make no sense are left
  out without a word. The server decides about the detail, whatever a phone sends.
- **Only an Allow to a text that named it.** An Allow says which text was on the screen (`copyVersion`), and
  `WATCH_DETAIL_COPY_VERSION` in `@boardsesh/consent` is the first one that names how somebody watches. An older app
  sends no number, so its Allow doesn't count. Nobody is asked again. See
  [which text they agreed to](../analytics/analytics-consent.md#which-text-they-agreed-to).
- **`videoWatchDetail`** says whether we keep the detail for them now. Settings › Videos tells them, and the app keeps
  the detail off the phone until this says yes.
- **A "No thanks" is written also when the clearing fails.** The next look they send clears what is left, and so does
  the daily job, for everybody whose newest answer doesn't allow it.
- **A phone can send late, twice, or together with another one.** Nothing goes back: not the last time, not the
  furthest point. Time watched and replays only add up for a look that is later than every one we have, so the same
  look counts once. What a second phone sends late can be missing from those two sums.
- **`watchedAt` is the phone's clock, and so is `sentAt`**, taken anew for every try. The difference between `sentAt`
  and our clock says when a look really happened, and that is what we compare with a Clear, the switch and the Allow.
  To tell the same look twice we use `watchedAt` as it came. Left out are looks from after `sentAt`, more than a day
  ahead of our clock, or older than 180 days. The time a request needs to reach us counts as part of the difference, so
  a look from the last moments before a Clear on another phone can stay.
- **`setVideoWatchHistory(enabled: false)`** clears everything in the same transaction. `clearClimbVideoWatches`
  clears and stays on. Both remember when, in `climb_video_watch_settings`, and looks from before that are ignored.
  So a phone that was offline can't bring back what was cleared. No row there means on.
- **The rows are in the climber's own [data export](../product/user-data-exports.md)**, without who posted a video.
- **Rows go** with the account and with the video (foreign keys), and 180 days after they last watched it, with the
  daily [`purge-user-activity`](../backend/scheduler.md#first-party-active-users).

What the app counts as a look, how it waits for a signal and the switch are in
[video-swiping.md](../product/video-swiping.md#what-they-watched).

The rules for adding things up are in `merge-watches.ts`, the rest is in `watches.ts`, both in
`packages/backend/src/services/hosted-beta/`.

### Keys

| Secret | Opens | Where it is set |
|---|---|---|
| `HOSTED_BETA_SERVICE_TOKEN` | Orders from the backend to the Worker. Links to send parts, and the links for the encoder | GitHub `Production` and Railway |
| `HOSTED_BETA_PLAYBACK_KEY` | Links to watch, and nothing else | GitHub `Production` and Railway |

Neither does the work of the other. Both are at least 32 printable ASCII characters without spaces or
line breaks, and they have to differ. Without a good playback key nobody can watch, the pilot
included, and posting goes on. When the two copies of it differ, the backend gives out links that the
Worker answers with 404.

### Pilot limits

- One unfinished upload per account, ten starts per day and twenty retained clips.
- Portrait MP4 or MOV, H.264 or HEVC. What goes up is at most 60 seconds and 250 MiB. What a tester picks can be
  longer and larger: they trim on the Post screen, and the phone makes [a large video](#a-large-video) smaller
  when it has to.
  The pilot screens set the portrait and 60-second limits. The encoder accepts more.
- In the pilot's screens, an owner removes an incomplete clip, or one on a wall whose access has
  changed, from any climb they can open. Losing access prevents new playback grants.

## How the phone keeps an upload going

`packages/mobile/src/lib/video-post/` holds the queue for posting a video to a climb (#9072). The Post
screen below adds to it.

- The queue is one saved record per account and one copy of each video, in the app's documents
  folder. It sends one video at a time, in the order they were posted. The upload links are not
  in that record. Only the native uploader's ledger keeps them, for as long as a part needs one.
- **With `native-video-upload` on**, new videos go up through the phone's own uploader, also with the app closed. What
  follows here is then only about getting a video ready, and about posts that started before. See
  [the native uploader](../mobile/long-running-tasks.md#the-native-uploader).
- The phone makes the video's id and asks `postClimbVideo` with it. The same request again answers
  which parts arrived, with fresh links. That one request covers a lost answer, an app that was
  closed and links that ran out. The server finishes the upload itself when the last part lands.
- **iPhone:** every part that is left is written to a file and handed to the system at once, so it
  carries on while the climber is in another app. Swiping Boardsesh away stops it until the next
  start. After a restart only the server knows which parts landed, so the queue asks, and waits
  while the number still grows. After 15 seconds without a new part it sends two parts itself. If
  only those two land, the system has stopped and the queue sends the rest. If others land too, it
  leaves the system to it and looks again after twice as long.
- **Android:** the app sends every part itself, two at a time. Below Android 14 nothing runs in the
  background: the upload pauses and carries on when the app is back on screen. Android 14 and later keep it
  running, see below.
- **iPhone on iOS 26 and later:** while something is made ready or uploading, the app asks iOS to keep it running
  (`BGContinuedProcessingTask`, `modules/background-work`, `lib/video-post/background-work.ts`). It asks only with
  the app in front and in answer to the climber: a tap on Post, Try again or Post now, or coming back to the app with
  something left (`climber-asked.ts`). Coming back means from another app or the lock screen: closing Control Center
  or a sheet of the phone's own is not. A cold start with posts that go on by themselves doesn't ask. The app counts as
  kept running only once iOS has handed the task over, within two seconds; a later handover is ended at once. iOS shows a card under the clock and in the Dynamic Island: "Posting to
  Boardsesh", what the row in Your videos says, and how far the whole run is. Being made ready and going up count half
  each, and the card never goes back. The card ends when nothing is left, and also when everything left waits for the
  climber: an answer about mobile data, or Wi-Fi. While it runs the queue counts the app as there (`keptRunning` in
  `PhoneState`): it sends what it would send with the app open, retries a dropped connection the way it does on
  screen, and sees a video go live. The question about mobile data still waits for the screen, because nobody can
  answer it in the card. Until it is answered no new part is written or handed to iOS (`post-upload.ts`); parts that
  iOS has already go on. The same holds without a network, as on the way from Wi-Fi to mobile data: a video that would
  wait there gets no new part until the phone says which network it is on (`holdForNextPart()`). Wi-Fi on which the
  app can't reach the server counts as no network too, so such a video gets no new part until the server answers again.
  - **Cancel in the card,** or iOS ending it, only stops keeping the app running. Nothing is taken back. The app
    doesn't ask again until the climber has been back in it. iOS doesn't say which of the two it was, so `onExpired`
    has the reason `system` for both.
  - **A moment to save.** `onExpiring` comes right before `onExpired`, on both phones. Work can use it to write down
    how far it got, on the phone only: on Android the job's network is already gone. The task ends once every listener
    is done, and half a second after the stop at the latest. That number is unmeasured: it is a careful guess until the
    real grace is timed on an iPhone. The app counts as no longer kept running from then on, for each source on the card too (`isOnCard`). Posts and the check don't
    use it: their queues save as they go.
  - **Swiping Boardsesh away** ends the card without telling the app, the same as before.
  - **When the last one is up**, or one didn't go up, and the climber is in another app or has the phone locked, a
    notification says so: "Your video is on Floats Your Boat", or "A video didn’t go up". Not under Control Center or
    a sheet of the phone's own: the toast says it there. Only with notifications already on: this never asks for them.
    A tap opens Your videos (`posted-video-notice.ts`). The card ends only once the phone has the notification, or
    three seconds later without it (`settle-within.ts`), because iOS can suspend the app as soon as the card ends.
    Should more come to post meanwhile, the same card carries on: from the background no new one could begin. Back in
    the app the toast doesn't say again that they are up (`noticed-posts.ts`), but it still says when only the climber
    can watch one because its log isn't saved yet.
  - **The GPU.** `plugins/with-background-work.js` takes `gpu`, which is true in `app.config.ts`. That adds the
    Background GPU Access entitlement and sets `BoardseshBackgroundGpu` in the Info.plist, so the app asks iOS for the
    GPU on phones that offer it, and a cut carries on in the background there. On a phone that doesn't offer it the cut
    waits for the app, and uploads still carry on. The `com.boardsesh.app` App ID has the capability and the app's
    provisioning profile (`IOS_APP_PROVISIONING_PROFILE_BASE64`) was made again with it on 2026-12-28. A profile
    without it fails signing: to go back, set `gpu: false`.
  - **One card for everything at work.** The phone runs one such task at a time, and the iPhone's
    [check of how videos end](../product/attempt-archive.md#with-the-phone-locked) can want it too. So posting and
    that check each take a handle from `lib/background-work/shared-work.ts`, never the module. Each still decides by
    itself when to ask and when it is done. The task begins with the first of them and ends with the last. With both
    at work the card has the title of the one that asked first and both lines: "Posting 1 of 2 · 40% · 3 of 12
    checked". The card never goes back: when one joins or leaves, it keeps what it showed and shares the rest
    between those still at work (`card-progress.ts`). The task ends the way the last one to leave ended, so a check
    that paused earlier does not make a later finished post end as not done. Posting counts as kept running only
    while it is on the card itself (`isOnCard`): a task held for the check alone changes nothing for uploads or the
    cut. Posting joins a task that runs with no new request, under the same rule as before (after the climber's tap).
    The check, like posting, waits up to three seconds for its notification to reach the phone before it lets go.
    Cancel in the card stops both: neither asks again until the climber is back in the app.
  - **With the `long-tasks` flag on** one policy does all this for every long-running task, by the same rules. The card
    then names the task that started last and counts the others ("Posting 3 videos and 1 more"), and on Android it has a
    Pause button for posting. See [long-running tasks](../mobile/long-running-tasks.md#in-the-background).
  - Below iOS 26, for posting below Android 14, and in a browser, the module says no and nothing above changes.
- **Android 14 and later:** the same rules, with a user-initiated data transfer job in place of the card
  (`modules/background-work/android`, `WorkJobService`). The app schedules it on the same taps, with the app on
  screen, and counts as kept running only once the system has started it, within five seconds; one that starts later
  is turned down. The job asks for any network: whether mobile data may be spent stays the queue's question. Its
  notification says the same as the iOS card, with a bar for how far the whole run is; it is low importance, under
  the channel for all work in progress, "In progress" in the climber's language (id `boardsesh_posting`, from when only
  posts used it), and a tap opens Your videos (`tapUrl` in the request). On Android 16 the bar is the system's own
  `ProgressStyle`; the app never asks for a place in the status bar. The
  notification goes when the job ends. The job tells the system how many bytes are left to send (none come down)
  and how many have gone, from the queue's own numbers: unknown while a video is still made ready, because its size
  isn't known yet. A job left over from a process that died is cancelled when the module starts, so it can't start
  the app only to be turned down.
  - **What keeps it going.** The job keeps the process and its network. The parts go through OkHttp
    (`expo-file-system`'s `UploadTask`), which doesn't care about the activity. React Native's timers do: they stop
    when the activity pauses unless a headless JS task is active (`JavaTimerManager`), and the queue's retries and
    waits are timers. So the job holds a headless task open while it runs and finishes it when it ends (`JsTimers.kt`).
  - **The cut goes on** while the job runs: media3 cuts on a thread of its own with an offscreen surface, so Your
    videos stops saying "Keep Boardsesh open." (`keepsCutGoing` in the module, `cut-goes-on.ts`). A cut that fails
    while the climber was away still starts over when they are back. While it waits for them nothing is made ready,
    so it counts as still (`cutWaitsForApp` in `cutting.ts`): the job and its notification end, the row says "Keep
    Boardsesh open." again, and the job may begin again once the climber is back in front. Nothing fails.
  - **Why it stopped.** `onExpired` says `network` for a lost connection, `heat` when the phone is severely hot, `user`
    when Android says the climber stopped it, and `system` for everything else. The Stop in Android's task manager
    ends the whole app and says nothing.
  - **Work on the phone itself** can have a foreground service (`WorkForegroundService`), on every Android version and
    without a network. An import requests `dataSync` with `mode: 'local'` when copying picked videos.
    Posting is a transfer, so it still runs under the job and still gets nothing below Android 14. Only video import uses the
    service yet. The service runs while any source on the card is local, the job while any source transfers, and both
    share one notification. One that is no longer needed goes only once the other runs, and the app hears `onExpired`
    only when neither is left. So a lost network ends the job and not the local work beside it, and a post beside
    local work goes on under the service (`WorkLedger.kt`). The service starts only with the app in front.
  - **A yes is about the source's own kind of work.** The system can start the job and refuse the service, or the other
    way round. `begin` and `isOnCard()` answer each source from its own one, and `onCardChange` tells when that changes.
    So an import beside an upload hears no when only the job runs, and its screen can say "Keep Boardsesh open until this
    finishes." An import calls `end` after a refusal, before retrying. An upload that goes
    on under the service after losing its job counts as not kept running, to be on the safe side.
  - **A second try.** What was refused or lost is asked for again when the app comes to the front, at most once in ten
    seconds, and when the source calls `begin` again.
  - **Six hours.** Android 15 and later stop the service after six hours a day with the app in the background; opening
    the app starts the count again. Boardsesh stops the service itself on every version after six hours in one go, or
    after ten minutes without an `update` from any source (`ServiceWatch.kt`): before Android 15 nothing else would
    end it for work that hangs. The app gets half a second to save and hears `system`. Not so for the job, which the
    system ends when it sees fit. Google Play needs a
    [declaration](mobile-store-release.md#foreground-service-declaration) for the service.
  - **What other work can use.** The module also takes one button for the notification, Pause or Stop. A tap only
    calls `onAction`: the app decides what to do, and the job goes on until it does. Notices about work that ended
    have a channel of their own, `DONE_CHANNEL_ID`, which exists after `ensureDoneChannel(name)`. Nothing uses
    that channel yet; the button only with the `long-tasks` flag on.
  - **No network, no job.** For posting, the system requires a network for this kind of job, so offline it never starts: the
    app hears no within five seconds and the cut waits for the app as before, with "Keep Boardsesh open." in Your
    videos. Losing the signal mid-cut stops the job (`onStopJob`): its notification goes, the row says "Keep
    Boardsesh open." again, and the uploads pause as they do without the job. A cut that dies after that starts over
    once the climber is back.
  - **The system stops it** when the network goes, after a long run, or when the phone is hot. The app hears it
    (`onStopJob`), stops counting as kept running and doesn't ask again until the climber is back. The system is not
    asked to run it again later. **Stop in the task manager** kills the process: the next start picks the videos up.
  - **Notifications off:** the app never asks for them here. The job still runs and the task manager lists it; only
    the notification isn't shown. The "video is up" notice needs them on, as on iOS.
- **Mobile data:** with over 50 MiB left to send, the climber is asked first. After "Wait for Wi-Fi"
  an iPhone gets no parts to send alone, because it would finish them over mobile data. Only what
  the server confirmed counts as sent. Android also counts a hotspot as mobile data. On an iPhone
  the network library does not tell a hotspot from other Wi-Fi, so there it goes without asking.
- **Saved sends:** the [posting confirmation](../product/attempt-archive.md#posting-saved-sends-together)
  offers **Post on Wi-Fi** for the whole selection, even when each cut is under 50 MiB. Each job records
  the choice before preparation and passes it to the upload queue. An app from before the choice sees a
  Wi-Fi preparation as a failed post and cannot upload it. **Post now** keeps the per-video check above.
- **Signing out** first asks the server to delete every video that is not there in full, for at most
  3 seconds, and then removes the queue and its videos. A delete that did not get through stays on
  the phone as a short record and is sent when that account signs in again.
- **A session that ran out** keeps the videos for the same account. Another account signing in
  removes them, apart from the deletes that account still owes the server.
- **A video taken back** stays on the list, unseen, until the server says it is deleted. A refusal
  is tried again.
- **A video the climb does not list** is not taken for deleted. After three looks the queue asks
  about its id, and only that answer counts.
- **An upload that expired** on the server starts over by itself, once, under a new id. After that
  the climber sees it as failed. One the server did not take for a while (`unavailable`) gets
  another go at the next start.
- **A record this version can't read**, because a newer version wrote it, stays with its video for
  when that version is back. It is not shown and not sent.
- A connection that drops is tried again after 1, 3, 8, 20, 45 and 60 seconds. If no part lands in
  any of them, the video shows as failed, and **Try again** or the next start picks it up.

## Posting a video from a climb

The [private video library](../product/attempt-archive.md) is available on capable native builds. Posting from it
requires posting access and a build with on-device export. Only a send offers **Post**. Opening it checks for an
existing post online. Replacement requires separately stopping or deleting that hosted copy in the player. The private
recording stays. Only **Post** starts an export, initially muted and trimmed to the selected interval (last 60 seconds
at most), in the crop that was picked for that video the last time. The phone queues only the approved cut, even for
small clips. Failed exports never fall back to the original. The queue gets its own file and upload id. No private
recording id, source path, tick, session, attempt number or original timing goes to the server. The library’s local
post reference means a post was queued. Check the posted video for its current status.

`/post-video` is one page, `PostSendView`, for one video and for
[several](../product/attempt-archive.md#posting-saved-sends-together). After Post the [page of the video
itself](#watching-a-video) takes its place. It is in `packages/mobile/src/components/video-post/`. Everything that asks
the server about climb videos is in `lib/video-post/climb-video-requests.ts`, and about reports in
`climb-video-report-requests.ts` next to it.

- **Who sees it.** `useClimbVideoAccess()` needs a signed-in account, a build with the video player, and
  `canPost` from the server. The app has no flag of its own for it. Without all three the player, the Logbook row
  and Settings look and work as they did. The last answer is kept on the phone per account, so a start
  without a signal still shows the ways in. Every way out of the account deletes it.
- **Ways in.** **+** on Beta Videos opens the phone's own picker, with no sheet before it. The Logbook
  row gets **Add video** for 7 days after a log. ⋯ → **Add beta video** on a climb goes to the picker too,
  from any list. For whoever can't post here, both still open the sheet for links.
  "Already posted a reel?" under the videos opens a small sheet to paste a link. It is not there while a video of
  theirs is on its way to that climb, and comes back once that one is live. A video shared from
  Photos opens **Which climb?** first
  ([Sharing a video to Boardsesh](../product/instagram-stories-sharing.md#sharing-a-video-to-boardsesh)).
- **Getting the video.** The phone hands a video over once all of it is copied, which takes a minute for a long
  one or one in iCloud (#9185). So the Post screen opens before the picker does, and the picker closes on it
  (`pickVideoToPost`, `use-pick-video-to-post.ts`). It says what the phone is doing, has **Cancel**, and goes on
  into Post when the video is there. The phone doesn't say how far it is, so there is no percentage.
  - The screen is see-through until the picker covers it, so whoever goes back in the picker is on the climb
    and saw nothing else. The phone doesn't say when its picker is there or gone: `behind-the-picker.ts` has the
    times that stand in for that. On an iPhone the picker is full screen here, because a card can be pulled down
    to see what is under it.
  - Until then the mini player, the pills and the board art under it have to stay too. Whatever goes by the route
    to know what a climber sees asks `useSegmentsInSight()` (`lib/see-through-screen.ts`) instead of
    `useSegments()`.
  - The picker can't open first and the screen under it later. iOS closes a picker for any screen that opens, and
    never tells whoever waits for it. So another screen on top of this one ends the pick on an iPhone.
  - The copy can't be stopped. After **Cancel**, signing out or a video shared from Photos it goes on, and its file
    is deleted when it comes.
  - Android opens its picker from the same line that it copies in, so a picker asked for during a copy comes up
    after it, wherever the climber is by then. Every pick waits for its place in that line first, and then for the
    app to be in front (`pickerIsFree` in `video-compare/pick-videos.ts`). The Post screen says so after a second.
    A pick from Compare is dropped when its screen goes away meanwhile. One that starts from a dialog of a
    screen that is gone already still opens.
  - Android can restart the app's screen behind its picker. That pick never gets an answer, and expo-image-picker
    turns the next one down at once. `pickVideos` asks once more then.
  - A video that can't be read or is too large is turned down here, with **Pick another**. So is one that isn't
    [full-screen portrait](#full-screen-portrait-only), on a build that can't crop.
- **Post** is two pages. [The look](../product/attempt-archive.md#posting-saved-sends-together) has the video, its
  climb with the grade and the angle, one row of tools (Crop, the strip, the sound and ⋯) and **Next**. The details
  (`SendDetails.tsx`) show the public video notice, the log and its audience, the board and **Post**. There are no stickers, no cover to
  choose and no tabs. The picture of a video is the middle of the trim. Trim and sound are data
  (`@boardsesh/video-edit`), and the sound starts off. A tap on the video plays
  and pauses it. The file goes up as it was picked, unless it is [large](#a-large-video) or [cropped](#cropping-a-video).
  A session that ends takes this screen with it, and the picked video too.
- **The details** say the log and when it was under the climb, then who can read the log and the board, each with a row that
  opens its own choice (`DetailsSheet.tsx`). While the logbook loads, when it didn't load, for a log that the logbook
  doesn't have yet, and for one that is still being saved it says that instead. Where nothing can be changed a row is
  only words. A board that nobody chose says **Choose**, and Post works without an answer. ⋯ → **Change log** on the
  look opens the logs (`PlaceSheet`).
- **The log** (`use-log-to-post.ts`, #9295). A video is on one log of its
  climber, and `logToPost()` in `lib/video-post/log-to-post.ts` picks it. The first of these that there is:
  1. the log they came from. Every way in that starts at a log hands over its uuid (`logUuids`);
  2. the log closest to when the video was filmed, within a day, a send before a try. `climbedAt` has no time zone,
     so half a day apart can be the same evening;
  3. for a video of the last day that no log is close to: **New log**;
  4. the newest log at this angle and this way round, then of any, a send before a try, as the server does;
  5. **New log**.

  A saved video that [nobody knows the filming time of](../product/attempt-archive.md#importing-a-session-from-photos)
  only has rule 1, and rule 5 when the climb has no logs. In between the look says so, and **Next** opens the logs. The
  server doesn't pick for it either, so while the logbook loads Post waits too.

  The sheet has the climber's logs here. The climb then goes up at the angle and the way round of that log, not of the
  board now. While the logbook loads the details explain that a matching log keeps its audience. A log they came from that
  the server says is gone doesn't count. The phone asks, because its own logbook can be older than the list they came
  from. A log that is still being saved has a name (`temp-…`) that only the phone knows, so Post waits for that.
- **A new log** has **Flash · Sent · Attempt** and the number of tries, and starts at Sent in 1. Post saves it, offline
  too, right before the video goes into the queue: at the time the video was filmed or else now, on the board of that
  row, and in the live session only when it was filmed during it on that board. For a saved video without a filming
  time it is the day of the session it was imported for, in that session. One uuid per screen
  (`SaveTickInput.uuid`), so two taps or another try never make a second log. After a crash between the two, rule 2
  finds the log that was saved. The server keeps the first log it got under a uuid, so when they changed something
  since a try whose answer got lost, the phone updates the log first, and posts nothing when that fails. When the
  upload fails later the log stays: they did climb it.
- **When a new log can't be saved.** On a phone, saved means that the log is in the phone's own queue
  ([offline-sync.md](../data/offline-sync.md)), so the video can be up before its log is, and the server can still
  refuse the log. What it would refuse is checked before Post: the first send of a Spraywall climb without a grade, and
  an audience that was chosen before the privacy settings changed. When the phone can't keep the log, nothing is
  posted. If the server later refuses the log, the posted video remains public on a public climb. No log
  identifier is exposed while the log is missing. The author can resolve the log under Sync issues in Settings
  or choose **Change log**.
- **What is on the page is what is posted.** Once they chose anything there, or tapped Post, a logbook that comes in no
  longer changes the log or who can read it (`pin` and `begin` in `use-log-to-post.ts`). When the privacy settings change
  after that they have to choose who can see a new log again, also when they come back to one of several. **Post 3**
  asks the server who can see each log right before its question, and once more when that video is cut. A log
  that opens up after the yes keeps its video back until they say yes again, and the others go on.
- **Who can see this log** changes the log only. Posting warns that videos on public climbs are public even
  on a private account. Opening a restricted log from the composer requires separate confirmation. A new log
  on a private account defaults to followers. Its audience is written in the same transaction as the log.
- **An older server** without `confirmPublicBeta` rejects a new post. Deploy the backend first.
- **The board** (`use-board-to-post.ts`). It starts with the board of the log, when they came from **Add video** in the
  Logbook. Until the server names it, or when the log has none, the row says **Choose** and guesses nothing.
  Without a log it is the board of the live session, then the active one, and each only when its type and layout are
  the climb's. Location is never used. The row explains when the board and gym names will be public and what
  viewers who lack access see. Without a signal the row explains what that depends on. The sheet has the climber's
  boards that fit, and **Don't show a board**. A climber without a board that fits can say [how big
  the wall was](#the-size-of-the-wall-without-a-board), and hears nothing about boards where there is no size to say. The
  queue saves the uuids of the board and the log and the id of the size with the video. The queue
  remembers public confirmation only for a post approved in the updated app.
- **After Post** the screen closes, back to where they came from, for one video and for several. It has nothing more to do:
  - **One owner.** `videoPosts` has everything from the yes on. What still has to be cut, checked once more and logged is a
    job in `lib/video-post/post-jobs.ts`, one at a time (`draft-job.ts` for a picked video, `send-jobs.ts` for several
    sends). A job that is done is in the upload queue under the same id. `withJobs` makes one list of both, so the card,
    the row, the sheet and the dot all read `postViews`. 
  - **Closed before the queue has it.** iOS stops a cut in the background and can then close the app, so what is still
    being made ready is written down (`post-markers.ts`, `jobStorage` in `post-storage.ts`: the queue's own MMKV, a second
    key per account). A marker has the id, the climb, the log and the edit, and for an archive send the attempt, the log
    as it was approved and a fingerprint of the video in their photos. No address of a file or a photo. It is written with
    Post and again when a log was saved or something failed. It goes when the queue has the video, when they remove it
    and at sign-out. A session that ran out keeps it for the same account.
  - **The session ran out during a cut.** An archive send waits then, and goes on once they are signed in again. If the app
    was closed while the queue made its own copy, the half copy goes and the send starts over.
  - **The next start** (`ResumePosts.tsx`) goes on with archive sends, under the same id and with the same checks: the
    video is still that one, the log is still there and open to nobody new, and the climb has no video of theirs. If the
    archive doesn't open within a minute they fail with **Try again**. A picked video is gone with the app: it says
    "Didn’t go up. Post it again." and can only be removed. The same goes for an archive send whose log was left to the
    server, because this phone hadn't loaded their logbook.
  - **What was filmed here** stays a file only while a job is at work on it (`films.hold()`), so a failure that nobody
    looks at doesn't keep the archive from moving films to their photos.
  - **A post that can't go into the queue** (its file or its log is gone, the server can't be asked) stays in the list as
    failed, with the reason and **Try again** where that can help.
  - **Where they see it** (`posting-now.ts` counts, once per whole percent): one row on top of
    [Your videos](../product/attempt-archive.md#your-videos), the ring on the card, and a dot on
    Profile in the tab bar: violet while something is on its way, red when something failed. The native bar has one
    colour for all its dots, so there it has Record's while Record has one too. While something is still being made ready
    the row says "Getting 2 of 5 ready" and "Keep Boardsesh open.", and the sheet "Keep Boardsesh open until they’re
    uploading." An iPhone that keeps the app running with the GPU says neither (`cut-goes-on.ts`, not before `gpu` is
    on, see above), and nor does an Android phone while its job runs: there the row has how
    many are on their way, and a video on the sheet only "Making a copy to post." The row has a title, one line and the
    track in every state, so the list under it doesn't move. The phone is kept awake only while a cut runs
    (`cutting.ts`).
  - **The sheet** (`PostingSheet.tsx`) lists all posts unless opened from Your videos on one climb, where it only lists posts for that climb. Each row shows the climb, how it is doing, how far, and **Try again**,
    **Post now**, **Wait for Wi-Fi**, **Stop posting** or **Remove this video**. The row, a card that isn't live yet and
    the line above the cards open it. The words are those of the player (`use-own-words.ts`). State changes are read
    out, percentages are not. A live one whose log the server doesn't have says that only they can watch, and
    **Change log** is right there. After **Wait for Wi-Fi** the upload goes on only while Boardsesh is open on Wi-Fi.
  - **When the last one is up** there is one message for all of them with **Watch** (`PostedToast.tsx`). Under a cover it
    could not be seen on an iPhone (`isToastInSight`), so it comes when the cover closes within 30 seconds, and when they
    are back in the app within a minute. After that it is dropped. For a video that only they can watch, because its log
    isn't saved, it says that. A failure has no message.
- **Files.** The picked file is in the cache and belongs to the screen, and from Post on to its job. It goes when the
  queue has its own copy, or when they remove a post that failed. One lent by Which climb? stays until it is posted.
  The part cut for Instagram goes the same way.
  Android's Instagram can still be reading either of them, so there they stay a little longer. A phone
  that clears its cache takes both. Sharing again then uses the queue's own copy, with the queue's own edit:
  of a large video that copy is only the part that was kept. An app that is killed leaves the picked file and the
  one for Instagram behind. A start at least an hour later deletes them. A picked video, and a copy in
  `boardsesh-reel-clips`, then stay if another video has been picked by then (`sweep-clip-leftovers.ts`).

### Cropping a video

**Crop** on Post (`CropView.tsx`) picks the part of a video that Boardsesh shows. It always fills 9:16, so there are
never bars, and the screen shows only that part. Done keeps it. Cancel and Android's Back leave it as it was.

- **Who sees it.** A video filmed sideways opens in Crop first, unless they come back to a send they approved. Any other
  shape that isn't 9:16 starts on its middle. An upright one has Crop only when it can be zoomed.
- **Fingers.** One finger moves the video and two zoom it. A tap plays it, and a double tap goes back out. There are no
  buttons for any of it: the words over the video say it until it was moved once. The gestures are those of Compare
  tries (`use-crop-gesture.ts`). `crop-layout.ts` turns what they did into the edit's own numbers.
- **Without fingers on the video.** The picture has everything as [accessibility actions](#without-dragging-or-pinching).
- **What is kept.** The crop is `layout` in the edit: `focusX`, `focusY` and, since the zoom, an optional `zoom`. Older
  apps read an edit with a zoom and leave the zoom out. `postFrame()` in `@boardsesh/video-edit` gives the cutter
  the same numbers, so the preview and the file show the same part.
- **How far in.** `mostZoomOf()`: twice at most, and never so far that fewer than 540 of the video's own pixels stay
  across the frame. A 1080p video filmed sideways stops at 1.125, and one in 720p only moves.
- **Every build can.** Crop doesn't ask what the build can do. 3.0 is the first one with these screens, and its cutter
  crops and zooms on both systems. `shapeProblem()` still asks `cropTools()` before it takes a video of another shape.
- **Posting.** The phone makes the cropped file with `makeSmallerCopy()`, whatever the size of the video. The picked
  file shows more than the climber chose, so it **never** goes up in its place: when the crop fails nothing is posted,
  and Post says so. The cropped file goes up also when it is the larger of the two. The server gets a 9:16 file and
  hears nothing of a crop.
- **The next time.** Done also keeps the crop on a private video (`Attempt.crop`, optional, so an older app still reads
  the record). The trim of Post is not kept there: the private clip can be longer than a post.
- **Instagram** starts with the same crop. **Show the whole clip** in its Trim and crop puts bars around all of it, and
  changes nothing on Boardsesh.
- **Several sends at once.** Each is cut to the crop that was approved for it. Changing the video, its log or its board
  in any way after Next takes the approval back, until the button is tapped on that page again (`isSamePost()`).

### The row under the video

A private video and a copy for Instagram have the same row (`TrimTools.tsx`): play and the strip with both ends of the
trim, and nothing else. Instagram has the sound at the end of it. Post has a row of its own (`PostTools.tsx`): Crop,
the same strip, the sound and ⋯, with no play button, no length under it and no arrows. A screen reader still moves
each handle by steps.

- **Under it** is how much is kept, such as "0:17 of 0:20". Once a handle is dragged, tapped or rested on, the arrows
  for 0.1 seconds of that handle stand there instead, under it. They stay in that place while they are tapped, so the
  next tap doesn't miss them, and go to the handle again with its next touch. They leave when the video plays, or when
  the picture is moved. Nothing around them changes place (`use-trim-touch.ts`, `nudge-place.ts`).
- **While a finger has a handle** its time is above it.
- **Trim and crop** (`TrimAndCrop.tsx`) is black, so the bars of a video that has them can't be told from the page. On a
  private video a double tap, or two fingers, goes from all of it to a full frame and back. **Show the whole clip** is
  a switch only for a copy for Instagram, where the bars are in the file.

### Without dragging or pinching

Everything that fingers do on these pages is also an accessibility action, in place of buttons that everybody would see.
`use-crop-actions.ts` has those of the picture: play, show more on the left, on the right, at the top or at the bottom,
zoom in and zoom out. A step is a tenth of the frame, and only what would do something is offered. Each handle of the
strip is adjustable by half a second. Activating a handle brings up its arrows for 0.1 seconds, which are plain buttons.

An iPhone reads out every published action, by its raw English name when it has no label. So `activate`, `increment`
and `decrement` are published on Android only (`row-accessibility-actions.ts`). An iPhone sends a double tap to
`onAccessibilityTap`, and both swipes to anything with the `adjustable` role.

| With | On the picture | On a handle |
|---|---|---|
| VoiceOver | Swipe up or down for an action, then double-tap | Swipe up or down. Double-tap for the arrows |
| TalkBack | The actions menu (tap with three fingers, or swipe up then right) | Volume keys, or swipe up or down. Double-tap for the arrows |
| Switch Control on iPhone | Select the picture. The actions are in the menu | Select the handle, then Increment or Decrement in the menu |
| Switch Access on Android | Select the picture. The actions are in its menu | Select the handle. The actions are in its menu |
| A keyboard on iPhone, with Full Keyboard Access | Tab to the picture, then Tab+Z for the actions | Tab to the handle, then Tab+Z |
| A keyboard on Android | Turn on Switch Access and give it two keys | The same |

A keyboard on Android without Switch Access can play, post and leave, and reaches no crop and no handle. Android has no
way of its own to run a custom action from a key.

### A large video

A camera can fill 500 MB with 45 seconds of 3K. The server encodes every video again, so a copy that the phone makes
first costs detail twice. Over Wi-Fi the picked video therefore goes up as it is when it can. Otherwise the phone makes
a smaller copy first (#9134), after the screen has closed. `lib/video-post/smaller-copy.ts` decides.

| | Mobile data, or not known | Wi-Fi |
|---|---|---|
| A copy of a video that isn't cropped | Over 100 MiB | Over 250 MiB, or over 120 Mbit/s |
| A copy of a picture that the server refuses as `too_large`, such as 8K | Always | Always |
| A copy of a cropped one, or one from the private library | Always | Always |
| What the copy may weigh | About 45 MB (`COPY_MAX_BYTES`) | Twice what the kept part weighs in the picked file, at least 45 MB and at most 200 MB (`copyLimit()`) |

- **Which connection.** The one at the tap on Post, by `isMeteredNow()`. For several sends it is asked before
  each cut. Which file goes up is not decided again later.
- **Leaving the Wi-Fi during the upload.** With Boardsesh in front, the upload stops and the climber is asked, when over
  50 MiB is left. In the background an iPhone finishes the parts that iOS already has over mobile data, without
  asking (`mustStop()`). That can now be up to 250 MiB, where a copy was about 45 MB. A personal hotspot counts as
  Wi-Fi on an iPhone, so the original goes up over one too.
- **When.** Only a build with the `VideoCut` module makes copies. Such a build takes a video of any size from the
  picker. A build without it still refuses one over 250 MiB, and says to trim it in Photos. Below 100 MiB sending the
  video over mobile data is quicker than waiting for a copy. A picture that is too large for the server never
  goes up itself: when its copy fails, nothing is posted and the sheet says to try again.
- **ProRes.** The server takes only H.264 and HEVC, and the picker doesn't say what is in a file. A camera's own H.264
  or HEVC stays under about 100 Mbit/s and ProRes is well over 120, so over Wi-Fi a video above that gets a copy as well.
  Without a known length there is no such check. AV1, VP9 and MKV picked on Android still go up as picked and are
  refused, at any size that needs no copy.
- **How large.** Over Wi-Fi it is twice the source because that is often HEVC and the copy is H.264. Without a known
  length the limit is 45 MB. That is under the 50 MiB from which the climber is asked about mobile data. It is also the
  limit of every copy for Instagram, whatever went up, because Meta asks for less than 50 MB on an iPhone. The phone
  gives up detail for the limit, never length. 45 MB costs a little of the picture that people watch: VMAF 84.2 where it was 86.9 for a clip of 60 seconds, and 86.3 where it
  was 87.5 for one of 44 seconds. Those were measured on a Mac with two clips at 60 frames a second. Android's
  encoders have not been measured. A build whose cutter has no `limitCut` makes the larger copy of before: 120 to
  176 MB for a minute at 60 frames a second, and about half that at 30.
- **What.** Only the part that is kept, with or without its sound, at the size and bit rate that the module also
  makes for Instagram. The queue gets that file with the edit that fits it, `editOfCut()`: all of the copy, and
  the cover on the same picture. The server never sees the rest of the clip. The copy for Instagram is made from the
  picked video, for as long as that is there.
- **On the screen.** The row and the sheet say that it is being made ready and to keep Boardsesh open, unless the cut
  can carry on in another app (below). The phone doesn't lock meanwhile, on any screen (`VideoPostRuntime.tsx`).
  **Stop posting** stops the copy. If it fails, the reason is on the sheet.
- **In another app.** iOS stops the work. It starts over by itself when the climber is back, at most twice
  (`cut-again.ts`, which a cut for Instagram uses too). For now that holds on iOS 26 too: the card from
  [How the phone keeps an upload going](#how-the-phone-keeps-an-upload-going) keeps the upload going, and the cut
  waits for the app until `gpu` is on. With it on, a phone whose `BGTaskScheduler.supportedResources` has the GPU asks
  for it, and the climber isn't told to keep the app open while that card runs. Whether the cut came back is still
  the real screen's to say: one that died in the background starts over once the climber is back. The cutter is
  `AVAssetExportSession` with our compositor. That it carries on with the GPU in the background is what Apple writes;
  it has not been seen on a phone yet.
- **Memory, on Android.** Many phones give the whole app 192 MB. A player can be open meanwhile, for example of
  another video. It holds about 40 MiB of the video (`lib/video-read-ahead.ts`). The cutter
  has a player of its own inside, from media3, which holds about 31 MiB of a file on the phone. expo-video has an
  older copy of that class, without the lower limit for files, so its players need ours (#9171).
- **When there is no copy**, or it is no smaller, the picked video goes up if it is at most 250 MiB, and never when
  it was [cropped](#cropping-a-video) or the server would refuse it. If not, the sheet says to pick a shorter part, to
  try again, or that the phone is full.
- **Clean-up.** The copy goes once the queue has its own, and also after a failure, Stop posting and
  signing out. Signing out during the copy posts nothing.

`vp run mobile:ios-shots -- --story post-send--one` draws the page without an account or a video. Its other states are in
`PostSend.stories.tsx`, Crop's in `Crop.stories.tsx`, and the wait for the video and the sheets in
`PostVideoScreen.stories.tsx`.

## The copy for Instagram

**Share to Instagram** opens `InstagramScreen` (#9080) from a posted video or a private send or attempt.
Each clip opens with **Cancel**, **Share**, a preview, **Add** and **Trim and crop**.

After an import, **Review sends for Instagram** on the wizard's last page opens the reachable sends of that import in filming
order. This action works independently of Boardsesh posting access. A private **Check the finish**
reminder appears beside the preview while the climber can still skip a video. The reminder stays on the
phone and never enters the edit or caption.

In **Your videos**, selecting multiple accessible sends also offers **Share to Instagram**. The draft keeps
the IDs in memory in selection order. `InstagramClip` checks the current account and looks up each send as
it opens, so returning from Instagram picks up changes to the next video. **Skip** uses the same discard
prompt as **Cancel**. Each **Share** needs a ready preview and a fresh tap. After Instagram opens, **Next
video** releases the previous preview and its Photos file. Nothing advances automatically. Only Instagram
can confirm publication.

| Piece | Where |
| --- | --- |
| The edit: stickers, layout, undo, what the exporter gets. Pure | `packages/shared/video-edit/src/` |
| The screen, the stage and the fingers on it | `packages/mobile/src/components/video-editor/` |
| Where the video comes from: a posted one, a private one | `video-player/use-video-on-instagram.tsx`, `video-post/InstagramClip.tsx` |
| The file for Instagram, and handing it over | `video-post/use-reel-clip.ts`, `use-reel-share.ts` |
| Making the copy, and which builds can | `packages/mobile/src/lib/video-edit/draw-clip.ts`, `exporter.ts` |
| The sticker it opens with | `lib/video-edit/last-sticker.ts` |

- **Two copies.** Boardsesh never gets a sticker: Post has none, and the queue gets `cleanEdit()`. Everything on this
  screen is only for the copy that goes to Instagram.
- **It opens with the sticker they shared with last** (`videoLastSticker`), which replaces the First sticker setting.
  With several on that video it is the board, or else how it went. "Flash", "Send" and "Sent in 4" come back only when
  the logbook says so for this climb and the video is a send. Otherwise, and where there is no board to draw, it is
  name and grade. Words and emoji are not remembered. A private video only knows the name of its climb, so the rest is
  looked up, and the board comes a moment later when nothing was changed yet.
- **Add** opens one sheet: Text, Board, Name and grade, Sent in N, Flash, Send and the emoji. One tap puts it on and
  closes the sheet. There is no Board on a Spraywall, because that art is someone's own wall.
- **A tapped sticker** changes the row to **Options** and **Remove**. Options has when it shows, the tries, the words
  and their colour, and moving, sizing and turning with buttons. A tap on the video plays it, or lets go of the sticker
  first. A thin line at the bottom edge shows how far it is. A screen reader gets a play button on the video.
- **Trim and crop** is a page with the crop, [one row](#the-row-under-the-video) for the trim and the sound, and **Show
  the whole clip**, which puts bars around a video of another shape. Done is one step to undo. A private video keeps its trim and its crop from here
  (`onTrimCrop`), once Instagram has opened, and not the sound or the bars. Nothing is kept about a video that they
  edited in Photos meanwhile. A private video whose own trim is longer than a minute opens at its last minute, because
  Instagram takes no more. Its trim is then only for the copy: the longer one in the library stays, and only the crop
  is kept.
- **Undo** is in the top bar once there is something to undo. Quick taps on one button, or holding it, are one step.
  Cancel and Android's Back ask "Discard your edits?" when something changed. Trim and crop asks for its own changes.
- **The trim** stops at 3 seconds, the least Reels takes. A shorter video can still be posted to Boardsesh. The screen
  says that a video is too short or too long only when it is, and Share is off then. `parseVideoEdit()` still reads a
  trim from 1 second up, from before that.
- **Builds.** All of this needs the exporter in `modules/video-cut`, and that needs a store build. `canDrawOnVideo()`
  asks for it once. Without it a private video has no Share to Instagram, and a posted one says to update Boardsesh. On
  the web none of this is there: `PostVideoScreen.web.tsx` draws nothing.
- **Places** are shares of a 9:16 frame, and sizes are in points of a frame 540 wide. The preview and the copy
  of 1080 x 1920 both scale from that, so they can't differ. `drawingOf()` is the only place that turns an edit
  into the exporter's numbers. It throws when a sticker has no picture.
- **A sticker** is an ordinary view, `StickerArt`. The screen shows it and the exporter takes a picture of
  that same component, laid out beside the screen by `useStickerSheet()`. The phone's text size does not
  change it. The board lets go of its pictures when the app goes to the background, so the sheet then starts
  over with new stickers. A copy that was taking its pictures at that moment fails, and Share tries again.
- **The board** is always on top, so nothing covers the climb. A video has at most one. Grade and angle have a line of
  their own, and get smaller before they would be cut.
- **The board before the video** (#9186). "Before" is a time only the board has. It then fills the screen for 1, 2,
  3 or 5 seconds, drawn as in the player by `BoardCard`, and the video and its sound start after it. The
  sticker keeps its place for when it goes back on the video. Only `canOpenVideo()` offers it: a store build
  that has the exporter but not `openWith` shows the other three times.
  - No player has footage for it, so `useCardClock` keeps the time there. The playhead is in front of the trim meanwhile,
    from the start minus the card.
  - It makes the copy longer: `drawnLength()`. A video of 59 to 60 seconds then no longer fits in Reels. Nothing
    is cut off for that. The screen says to trim it.
- **Fingers** move stickers on the UI thread. React hears of a drag when it starts and when it ends. Every drag,
  pinch and turn has buttons too, and a screen reader gets them as named actions on the sticker.
- **Making it.** The copy is made when they tap Share. How far it is stands in place of the row, and Cancel stops it.
  If iOS interrupts the export, it retries when the climber returns, at most twice. If the copy finishes while
  Boardsesh is in the background, it waits for the app to come back before opening Instagram. Navigating to
  another page, closing the editor or signing out cancels the handoff and releases the waiting copy.
  Tap Share again to retry from the editor. The iPhone also checks that Boardsesh is
  active just before putting the Reel on the clipboard. A failed export never sends a video missing its stickers.
- **The first time** the screen also asks to check that anyone they can recognise is fine with it.
- **Back from Instagram** there is a page with the caption and **Open Instagram again**
  (`InstagramAfter.tsx`). Boardsesh only knows that Instagram opened, so it never says that something was
  posted there. On an iPhone the video travels on the clipboard. **Copy caption** puts the text there on its own.
- **Save to Photos** lets the climber pick the Reel manually if Instagram opens without it. The button appears
  on builds with the native video saver. Only a tap requests access to add the video. Boardsesh rechecks the
  archive and the size of the file it handed off, then saves that file. If the phone cleared the copy,
  **Open Instagram again** makes a fresh one. Saving never advances the selection or posts a video.
- **Files.** Instagram gets the file as it is only when that belongs to nobody else, with nothing on it and nothing cut
  off. A file of the queue or of the library always goes as a copy, and never larger than 50 MB. The pictures of the
  stickers go as soon as the copy is there, or isn't. The copy goes with the screen. Cancel, closing the screen and
  another account all stop the work and take its files.
- **Nothing is counted** about a video that isn't on Boardsesh: no analytics and no error reports (`isPosted`).
- **Reading an old edit.** An edit from before the stickers has no layers and no layout, and reads as it did.
  `parseVideoEdit()` refuses one with a sticker or a layout it can't make sense of. A layer that a newer
  version wrote is kept as it is, and drawing it fails rather than leaving it out. No sticker is ever stored
  today: the queue has the clean edit, and the one of this screen is only in memory.

The states are in `InstagramEditor.stories.tsx`: `vp run mobile:ios-shots -- --story instagram-editor--opening`.

## Watching a video

`/video` is the player, a black cover like Compare (#9074). A card opens it with `openVideo()`, which hands
the video and the list it is in over in memory: the route holds an id and nothing else, so an old link closes
again. Swiping from one to the next is in [video-swiping.md](../product/video-swiping.md).

| Piece | Where, in `packages/mobile/src/` |
| --- | --- |
| One list from the queue, the server and the links. Pure | `lib/climb-videos/merge-videos.ts`, `fold-links.ts`, `shown-video.ts` |
| The one card, its ring, the line above the cards | `components/climb-videos/VideoCardFace.tsx`, `HostedVideoCard.tsx`, `VideosLine.tsx` |
| The player: the pages, and what can be done with the video on one | `components/video-player/VideoPager.tsx`, `PagedVideo.tsx` |
| One video on a whole screen, and where everything on it goes | `components/video-player/FeedPage.tsx`, `page-layout.ts` |
| The video in it, and the player behind that | `components/video-player/VideoPage.tsx`, `WatchPlayer.tsx` |
| Fingers on the footage, and looking closely | `components/video-player/use-page-gestures.ts`, `use-study.ts` |
| The climb on it, and opening it | `components/video-player/use-video-climb.ts`, `use-open-climb.ts` |
| Links, and new ones before they run out | `components/video-player/use-video-links.ts` |
| Downloading a file: Compare, Save video, Instagram | `lib/climb-videos/video-file.ts`, `components/climb-videos/use-get-video.ts` |

- **Who sees it.** `canWatch` in `useClimbVideoAccess()`. Without it the climb, the profile shelf and the
  See all grid ask for links only, and look as they did. A climber who can post but not watch, as while the
  backend has no playback key, still sees their own on its way in all three, with its climb and its state.
- **One card.** A video posted here is a button and opens the player. One on Instagram or TikTok is a link
  and opens there. Both are `VideoCardFace`. Cards never play. The ring turns while there is nothing to
  count, and stands still with Reduce Motion on.
- **The order.** The climber's own unfinished videos, newest first, then the server's list as it comes, then
  the links. A video that is both in the queue and in the server's list is one card. It keeps its place from
  the first percent until after it is live, because the queue remembers it for a while.
- **A send that is both here and on Instagram or TikTok** is one card, the video's, on the climb, on a profile and
  in Fresh beta on Home. The line counts one. A live video stands in for its `linksElsewhere` and for a link on the
  same log (`fold-links.ts`). While it is on its way, failed, taken down or gone, the link has its own card.
- **The words.** How the climber's own video is doing replaces "3 videos" in the line above the cards, so no
  card moves. Words that don't fit on one line take a second one, because nothing in it is ever cut. With
  Beta Videos folded the header has the short form. `useVideoWords()` has them all, for the climb, the
  profile and the grid. A change is read out on the screen in front, folded or not (`use-video-news.ts`). A
  percentage never is.
- **The count** waits for both lists. One of them alone, or one that failed, counts too few, so then the line
  says nothing or that some didn't load.
- **Their own video** plays from the file on this phone, and only the part they kept. It goes on playing from
  there when it goes live meanwhile. The next visit streams.
- **Links.** `climbVideoPlayback` gives an HLS link to watch and an MP4 link for Compare, saving and
  Instagram. In the player `climbVideoPlaybacks` gives those of the videos after it along with them. The links stay in the player: never in the query cache, on the disk or in a log. New ones come a
  minute before the old ones run out, or when the player stops after it has played. It goes on from the same
  second, and stays paused if it was.
- **The page** (#9143). The video has the full width of the phone and is never cropped. On a screen too short
  for that it goes up behind the clock first, and only then gets smaller. What it leaves free on a phone shows its own
  still, blurred and at 45% of its light. That is drawn once and in the same mask for session replay. On an iPad and an
  open iPhone Duo, and while the comments are open, it is black. The controls float over that: the line near the bottom
  edge, and nothing to press below it. The names are bottom left over a dark fade, with Follow for someone they don't
  follow yet. On the right are the heart, Compare and the climb's picture. With enough black beside the video, as on an
  iPad or an open iPhone Duo, the picture and then the names move into it, and the controls get a strip under the
  video. The sound is at the top, next to ⋯. It starts over at the end.
- **Speed** is one button at the bottom right while the video plays, with the speed on it. At 2× it is white. A tap
  opens the study row and the video plays on: one frame back, one frame forward, the loop, and 2×, 1×, ¾, ½ and ¼. It
  closes 3 seconds after the last touch. Paused or slower than 1× the row is there by itself, after a pause only once
  350 ms went by, and until 350 ms after the video plays again. So a double tap leaves it as it was. It stands 22
  points above the line, which leaves a finger 26 points to take the line by. **Always show every speed** in
  Settings › Videos › Buttons beside a video has the five speeds there at 1× too, and the other buttons still go 3 seconds after slow motion ends. With a screen reader the row is always open and starts with play. Compare keeps its own bar,
  with one button that goes through 2×, 1×, ½ and ¼.
- **Nothing in front of a move.** Slower than 1×, the names, the fade and the buttons on the right go away.
  They also do after a frame step or a drag, until the video plays on. With Reduce Motion on they go at
  once. While a screen reader is on they stay, because it can only find what is on the screen.
- **Fingers.** A tap pauses as soon as the finger is up. Holding plays at the slow speed they used last on any video, ½
  at first, and letting go brings back the old speed, or the pause. Dragging sideways scrubs. Two quick taps
  like the video, and the first of them still pauses at once: see [Likes](../product/video-swiping.md#likes).
- **A paused video stays paused** when they pick a speed. On iPhone a player that gets a speed starts, so the
  deck keeps the speed until it plays (`compare-deck.ts`).
- **Players come and go, the page stays.** A new link, another screen on top or a return from the background
  only swaps `WatchPlayer`. `VideoPage` keeps the page around it, so an open menu, the place of a screen
  reader and a "Requested" on Follow survive. The next player goes on from the same second. It never takes over
  the speed or the pause of a hold or a drag that was still going on.
- **The climb.** A tap on its line or its picture closes the video and opens the climb in the play drawer, to look
  at. Put on board and the queue are in there. When that climb's drawer is already under the video, closing is enough
  ([Fingers](../product/video-swiping.md#fingers)). A mirrored video gives a mirrored climb to the
  board, the queue and the player: `useVideoClimb` sets the climb's own `mirrored`, the only thing the wall
  reads. From a profile the app has only the climb's name, id and layout. It looks the
  climb up in the boards downloaded to this phone, which also know its sizes. When it is in none of them it is
  drawn on the largest size of its layout. On a Woods board that could be another climb, and a Spraywall this
  phone has not opened can't be read, so there the line is only words.
- **Compare** picks a try and downloads the video at the same time ([Compare tries](../product/compare-tries.md)).
- **Climb later**, the filled button above the climb's picture, saves the climb of somebody else's video
  ([Climb later](../product/climb-later.md#on-a-video)).
- **Where it was filmed** is the line under the climb: "Kilter Fullride · Blochaus", or
  only "Kilter Board" when the board can't be named (`videoPlace()`). A tap on it closes the video and opens the
  gym's page. From a climb it closes the climb's player as well (`leaveClimb`, which their profile goes through
  too), or the page would be a modal on top of it
  ([Same-navigator modal inheritance](../mobile/mobile-sheets-vs-routes.md)). Without a gym, and for an admin who looks at a report, it is only words. On their own video a second
  line says when others see less than they do. While a video of theirs is not live, how it is doing stands there.
- **⋯** has **Change log**, **Change board**, Share to Instagram, Save video, Share link and Delete on the climber's own. **Change
  board** is there once the video is live, however old it is. On someone else's it has
  their profile and Share link. **Open on Instagram** or **Open on TikTok** is on both when the video stands in for a
  link (`use-links-elsewhere.ts`), with **Report Instagram link** or **Report TikTok link** next to it for whoever is
  signed in. After a line come **Report video**, **Report Sam**, **Block Sam** and, for the
  owner of the Spraywall, **Take off my wall** ([Reports](#reports-blocks-and-the-rules)). Whoever is signed out
  can watch, but has no Report and no Block: the server takes neither without an account. **Save video**
  goes through the phone's share sheet. **Share link** gives the video itself, `www.boardsesh.com/video?id={id}`,
  where the climb has a public page to share; it is never shortened, because the short-link service only takes
  climb and board pages. It is not there on a profile, which doesn't know which board the climb is on.
- **A link to one video** opens that video. The player keeps nothing about a video in memory past the app's life,
  so a link that finds nothing there asks `climbVideo(id)` for it and shows it on its own, with no list around it
  (`use-cold-video.ts`). Only a lower-case UUID is ever sent. A video this climber may not watch, a malformed id,
  no answer and one that never existed all show the same "This video isn't available", with **Find a climb**. A
  build without the video player closes again, as before. In the browser app (`VideoScreen.web.tsx`) a
  signed-out visitor goes to sign in first and comes back to the video
  ([expo-web-deployment.md](./expo-web-deployment.md#signed-out-read-only-routes-the-next-return)); the
  browser plays the MP4 in a plain `<video>`, asks for a new link a minute before the old one ends and once more
  when the one it has fails. When another account signs in, the video and its links go and the server is asked
  again for that account. When to ask for a new link, and what a video id looks like, are `@boardsesh/video-links`,
  which www's player reads too.
- **What a video link can't do yet.** Someone signed out who opens a video link in the phone app goes to sign-in
  and does not come back to the video: the phone keeps only board and climb links through sign-in
  (`board-deep-link.ts`). On Android the app doesn't claim `/video`, so the link opens in the browser and plays on
  www (`/video?id=`, no account needed), until a native release adds that app-link claim
  (`plugins/android-app-links.js`). On iOS the app
  claims every www path and opens it itself.
- **Delete** asks first, in the words for where the video is: on the climb, still on its way, or taken down. For one on
  a log, the log keeps its own likes and comments. The video's conversation transfers only when the audience
  and attribution checks above permit it.
  One that is still in this phone's queue is taken back by the queue. The card goes at once, and stays gone
  when an older answer from the server still has it (`gone-videos.ts`).
- **Deleted on another phone.** `REMOVED` means that, and never that we took a video down: that one stays
  `READY` and gets a `removedReason`, which is the `taken-down` stage here. A phone that still has a deleted
  one in its queue says "Yours was deleted." and offers to remove its own copy.
- **An account that signs out** closes the player, stops the download and gets nothing from an answer that
  comes later. The account's generation is part of both lists' keys.
- **Session replays** mask images but not videos. Every view with a frame in it sits in a `PostHogMaskView`,
  the posters too. Text isn't masked either, so the cards of the admins' queues sit in one as well.
- The session feed and a session's page show links only.

The cards and the player are drawn without a server in `VideoCards.stories.tsx` and
`VideoScreen.stories.tsx`: `vp run mobile:ios-shots -- --story video-cards--posting` and
`--story video-screen--expired`. `video-screen--slow`, `--paused`, `--climb` and `--long-names` are the ones
to look at after a change to the page.

### The picture on a log

A row of a logbook shows a small picture when that log has a video. It is on the Logbook tab and its session cards,
on another climber's logbook, on the player's Logbook and Climbers cards, in both full lists and on top of a log's
thread.

| What | File in `packages/mobile/src` |
| --- | --- |
| The request, one for a page of rows, and what came back | `components/climb-videos/use-log-extras.ts`, `lib/climb-videos/log-extras.ts` |
| Saved attempts by log, read once after each change to the library | `lib/attempts/log-clips.ts` |
| Joining posted videos, saved attempts and the queue. Pure | `lib/climb-videos/log-videos.ts` |
| What became of a post that is missing from a list | `lib/climb-videos/post-fates.ts`, `post-proofs.ts`, `ask-own-post.ts` |
| Giving a saved attempt the new id of its post | `lib/attempts/follow-posts.ts`, `lib/climb-videos/post-names.ts` |
| Which post a saved attempt became, until the library has it | `lib/attempts/post-links.ts`, `lib/attempts/published-attempt.ts` |
| The videos of one row | `components/climb-videos/use-log-videos.ts` |
| The picture, its tap, and what the tap opens | `LogVideoPicture.tsx`, `LogVideoThumb.tsx`, `open-log-videos.ts` next to it |

- **What it stands for.** The newest live video is in front, else the climber's own that isn't live yet, else their
  newest saved attempt. Up to two more peek out behind it, and a number says how many there are. A lock means that
  all of them are only on this phone. An attempt that was posted counts once: its `postId` is the id of the video.
- **A posted attempt that isn't in the log's list** proves nothing: lists end somewhere, and a post can be on another
  log. The app calls it private only once the post is known to be gone: this phone deleted it, the server says that it
  was removed, or the server doesn't have it any more (a climber gets their own in every state). That last one counts
  only for a video that this phone saw on Boardsesh or sent itself, or that the server still doesn't have 30 days after
  it first said so. Another phone with the same personal folder can know the id of a post that isn't sent yet. The
  proof is kept on the phone (`post-proofs.ts`), also after a sign-out: that one takes back what was still on its way,
  while the saved attempt stays. It is a list of ids and says nothing about who or what is in a video.
- **Until a post is known to be gone** its attempt isn't counted and has no lock, **All your videos** in the ⋯ of the log's
  videos leads to it, and a row with nothing else has no picture. Nothing is asked about a post that this phone is
  still sending. An answer is kept in memory for 15 minutes. A question that failed is asked again when a list comes in
  or the app comes back. While the server's list isn't in, or came without the names of the logs, the attempt stands on
  its row without a lock. "Posted" in Your videos goes off by the same rule.
- **A video in this phone's queue** is on the row of its log from the moment it is posted, on the climber's own logbook only.
  The queue keeps a post until the app restarts, so once the server has said which log a video is on, that counts. One
  that waits for the server to pick a log is on no row yet.
- **A post under a new id.** An upload that expired, or **Try again** after our own failure, goes up under a new id. The
  queue keeps the ids before it with the post (`earlierIds`), and `follow-posts.ts` gives the saved attempt the new one.
  `post-names.ts` keeps "old id, new id" on the phone until that is done, for at most 500 posts. So it also happens
  after a restart, a sign-out, or once the queue forgot the live video. Until then everything on the phone reads the
  attempt by the new id. The queue takes the old one off the screens, and that says nothing about the video. Each pair
  has the id of its account with it, so deleting the account on this phone drops them.
- **An attempt that was just posted.** `markPublished` first notes "this attempt, that post, that log" on the phone
  (`post-links.ts`) and then writes it to the library. When the library is locked just then, the note stays: the
  attempt reads as posted everywhere, so its video counts once and it can't be moved or posted again, and
  `follow-posts.ts` writes it down later, also after a restart or a sign-out. The note is not in the upload queue,
  which never hears which attempt a video came from. At most 500, by account, gone when the account is deleted here.
- **The number.** `videoCount` only adds to what the list has when the list is full (10 videos). For the climber it
  counts what deleting the log would take, with the videos on a hidden copy of it, and those open nowhere.
- **Who sees what.** On their own log a climber sees every video of theirs, whoever else may watch it, and their
  saved attempts. On somebody else's log there are only live videos, and only those that the server gives to this viewer.
- **The tap** always plays. On another climber's log: that log's videos first, then the climber's videos that come after
  these in their own list. Newer ones are not in it. On your own: what is posted first, then the private attempts, and
  then your next logs, or all of your videos of the climb in its own player
  ([Your own logs](../product/video-swiping.md#your-own-logs)). Editing is behind **Trim and crop**.
- **One request for a page.** `logExtras` takes up to 100 logs. The list asks, and each row reads its own answer, so a new
  page draws no row again. The same answer has the likes and comments of each log, which a row
  [says in words](../mobile/screens/19-logbook.md). The answers have links in them and stay in memory only. A logbook that stays open asks
  again every 45 minutes, because a link to a picture runs out after an hour at the earliest. A picture that fails is a
  plain card that still opens the video.
- **In the climb's own player** the climb's list of videos names the log of each (`logUuid`), so there is no request
  for it. A climber can check who can read the log through `logExtras`.
- **Without watching**, signed out, or with **Videos** off in the Logbook's view options, there is no picture and no room
  is kept. The Logbook still asks for the likes and comments, unless **Likes and comments** is off too. A climber who can't watch still sees their own saved attempts.
- **An older server** doesn't know `logExtras` or `logUuid`. The app remembers that for 15 minutes and leaves the rows
  as they were. Every list of videos is asked for again without `logUuid` (`ask-for-videos.ts`).
- **Privacy.** After a climber changes who sees a log, on this phone, the pictures and the lists of videos on screen ask again.
  Previously issued playback links expire on their own. The audience of a log in `logExtras` applies to its notes and
  results. The player reads the video’s own visibility with `useVideoAudience()`. Once public beta is enabled, the video
  stays public even when the linked log is restricted or has yet to sync.

## Reports, blocks and the rules

What climbers can do about a video or about each other, and what the admins do with it (#9077).

| Piece | Where, in `packages/mobile/src/` |
| --- | --- |
| Requests about reports and the queue | `lib/video-post/climb-video-report-requests.ts` |
| Requests about blocking | `lib/user-blocks/user-block-requests.ts` |
| Everything on the player: report, block, taken down | `components/video-player/use-video-trust.tsx` |
| Reporting a climber, on the player and on a profile | `components/user-reports/`, `lib/user-reports/` |
| Blocking, on the player and on a profile | `lib/user-blocks/blocked-users.ts`, `components/user-blocks/` |
| Before you post | `lib/video-post/video-rules.ts`, `components/video-post/use-video-rules.tsx` |
| The queue for admins, `/moderation/videos` | `components/video-review/`, `lib/video-review/` |
| Shared with other reports: sending one, its sheet with Also block, its note, its lines in a queue, a queue that loads or can't | `components/report-problem/use-report.ts`, `ReportSheet.tsx`, `ReportNote.tsx`, `components/moderation/ReportLines.tsx`, `use-queue-placard.tsx` |
| Shared by the queues: a card with its menu, how far each decision is, stopping somebody from posting, the bar of the page | `components/moderation/ReviewCard.tsx`, `use-queue-decisions.ts`, `use-change-posting.ts`, `ModerationHeader.tsx` |
| Shared by the queues: taking an answered card off the pages, also when another one is still loading | `lib/moderation/change-pages.ts` |
| Shared by the queues for climbers and links: the pages, an answer and what can go wrong with it, the list | `lib/moderation/use-review-queue.ts`, `components/moderation/use-queue-pages.tsx`, `ReviewQueueList.tsx` |
| What a notice says and opens | `components/notifications/video-notice.ts`, `use-open-video-notice.ts` |
| Shared with the notice about a link: a tap that asks the server first | `components/notifications/use-ask-on-tap.ts` |

The profile's ⋯ and Settings › Privacy › **Blocked climbers** have no switch in front of them. The
notification feed asks for `climbVideoNotice`, so this app only works with a backend that knows it.

- **Report.** Six reasons, and a note that only "Something else" needs. The video leaves every screen the
  moment they send it (`gone-videos.ts`), and comes back only when the report did not go through, with what
  they wrote still there. One that is gone by then stays away. The player closes with the sheet. When
  another sheet pushed this one away while the report was on its way, a dialog says that it failed and
  sends the same report on **Try again**.
- **Report a climber**, in the ⋯ of their profile and of their video. It has four reasons of its own and hides
  nothing, so the page stays, and the video waits where it was ([Reporting a climber](../product/climber-reports.md)).
- **Report and block together** go in that order, because a blocked climber's video can't be reported any
  more. When only the block fails, the report counts and the sheet offers the block again.
- **Block.** `gone-videos.ts` takes the climber's id too, which hides every video of theirs at once. Then
  everything asked before the block is stopped, their own pages are forgotten and the rest is asked for
  again, by the same rule as a change of privacy (`privacy-cache.ts`). An answer from before the block that
  comes in late is dropped. A climber who was unblocked on another phone comes back here with the next list
  of blocked climbers, which profiles and Settings ask for. Videos they reported stay away.
- **Their profile** after a block has their name, "You blocked Sam" and **Unblock**. The server answers for
  it like for a private account, so `ProfileVisibilityGate` looks at the block first. While it doesn't know,
  it waits: the private page has a Follow button.
- **Nobody is told.** A block that can't be made says "This climber isn't here any more", also when the other
  one blocks them. Nothing in the app may say that somebody blocks you, or who reported a video. Only an
  admin sees names in the queue.
- **Before you post** comes before the picker, once per account and version of the rules, and is saved on the
  server. When the rules changed while they were reading, the sheet says so and stays. A video the server
  refused for them (`rules`) waits with **See the rules**, and goes on by itself after **Agree**. For a first
  comment on a video the same sheet is called **Before you comment**.
- **Taken down.** Only its climber still has the card, with **See why**: the reason, the day we delete it,
  Save video, **Ask us to look again** once, and Delete now. While we check a report it says only that, not
  what was reported. When the video is put back while they read it, the sheet goes and a dialog says so.
- **A notice about their own video** opens the same sheet with the video as it is now, never as it was when
  the notice went out: the app asks for that one video (`climbVideo`). When there is none, it says "This video is
  gone". With watching switched off the server has no answer either, and the app says "We can't show this video
  right now" instead. The page with the rules says to email us then.
- **A notice about a report** says what became of it, also without the climb's name. The server leaves that
  out when the climb is on the wall of somebody they blocked. "It's up" is said and not "It stays up", because
  it can come after "We took down", when an appeal was right.
- **Stopped from posting.** Under the Beta Videos of a climb it says "We stopped you from posting videos",
  where the line about links is for the others (`PostingStoppedLine.tsx`). The + is still there for them and
  adds a link, like for everybody who can't post.
- **Take off my wall** is on videos opened from a climb on a Spraywall, for its owner. It asks first, because
  it is for good.
- **The queue** opens from Moderation and is for global admins. The server decides that, the app only hides
  the way in. A decision carries the `revision` of what the admin saw, so one that came in meanwhile sends
  them back to look again. The playback links in the queue stay in memory while it is open, like the ones in
  the player. Each is handed out once, because a video that gets hidden after the page came in needs other
  links. **Try again** asks for those.
- **Messages** are dialogs, not toasts: on iOS a toast draws behind the player.

Links to Instagram and TikTok have [reports of their own](../product/beta-link-reports.md), from the ⋯ on their
card.

The states are in `VideoTrust.stories.tsx`, `ReportClimber.stories.tsx`, `BlockedClimbers.stories.tsx` and
`VideoReports.stories.tsx`: `vp run mobile:ios-shots -- --story video-trust--report`,
`--story report-climber--report`, `--story blocked-climbers--list` and `--story video-reports--queue`.

## Run it on your machine

`dev:video` and the backend can run independently of the app. For the phone steps,
use the native release branch containing [the video client](https://github.com/boardsesh/boardsesh/pull/9043).

`vp run dev:video` runs the real Worker, storage, queue and FFmpeg encoder locally. A 20-second
clip is ready to watch about 20 seconds after upload. You need Docker running, and Tailscale with
HTTPS certificates turned on for your tailnet, because every hop requires HTTPS that a phone
already trusts.

1. Run `vp run dev:video` and leave it open. The first run builds the encoder image.
2. In a second terminal, run the first command it prints. It loads
   `.boardsesh/video/backend.env`, then starts the database, backend and web app.
   In a third, run the second one to start Metro. Use the address from the
   `[dev] Backend:` line, because the port and HTTPS depend on your machine.
3. Sign in as `test@boardsesh.com` / `test`. Every local account can post and watch, because
   `backend.env` turns both [switches](#switches) on with `FEATURE_FLAG_OVERRIDES`.
4. Open a climb, then tap **+** on **Beta Videos**.

The app must be a build that includes `expo-video`. Clips, the certificate and both secrets
stay in `.boardsesh/video`, which git ignores. Delete that folder to start clean. Local settings
come from `infra/video/wrangler.json` and `infra/video/encoder/Dockerfile` on every start, so
restart after changing either.

A clip that stays in processing means the encoder could not reach the Worker. Check
the `dev:video` output for `Encoder unavailable`.

## Rollout

**Deploy the backend first.** Leave `HOSTED_BETA_ENABLED` unset or false. No new
secret or mobile release is required for this step.
The [production workflow](../../.github/workflows/production-deploy.yml) runs database
migrations before deploying the Railway backend. The Cloudflare job applies the bucket
definitions with the existing Production account ID and API token. The
[encoder workflow](../../.github/workflows/hosted-beta-video.yml) only builds and tests
the image on pull requests. The Worker and the encoder deploy [by themselves](#how-the-video-server-deploys)
after the production workflow.

Before activating the pilot, check the following on the deployed revision.

1. Confirm migration `0390_hosted_beta_videos` and the Railway deployment succeeded.
   Check that the cleanup job registered and that a signed-in query for
   `{ hostedBetaEnabled }` returns `false`.
2. Check the Cloudflare log for `skipping R2 buckets`. A missing account ID or
   missing R2 permissions can leave that job green. Verify `boardsesh-beta-sources`
   and `boardsesh-beta-playback` exist and neither has a custom domain or public
   r2.dev access. The source bucket expires completed objects under `uploads/`
   after seven days as a backstop.

**Activate separately.** The pilot needs [two shared secrets](#keys) and three ordinary backend
settings. Keep the Cloudflare deployment token separate. No R2 credentials
belong in the app or backend.

1. Use a Cloudflare account with [Containers](https://developers.cloudflare.com/containers/get-started/)
   enabled. The GitHub `Production` environment needs `CLOUDFLARE_ACCOUNT_ID` and
   `CLOUDFLARE_API_TOKEN` with zone and DNS read access plus permissions to manage R2,
   Workers, custom domains, Queues and Containers.
   If the buckets are missing, resolve the skipped [zone deployment](cloudflare.md) first.
2. Make two random secrets, for example with `openssl rand -hex 32`. Save one as
   `HOSTED_BETA_SERVICE_TOKEN` and the other as `HOSTED_BETA_PLAYBACK_KEY`, each with the same
   value in the Railway backend and in the GitHub `Production` secrets. Set `HOSTED_BETA_WORKER_URL=https://video.boardsesh.com`
   on Railway. Keep `HOSTED_BETA_ENABLED=false` through the first deployment.
3. Run [Video Server Deploy](../../.github/workflows/deploy-hosted-beta.yml) from
   Actions on `main`. The job checks both private buckets and the hostname, applies and
   verifies the seven-day expiry, and creates missing queues. It stops on a conflicting
   DNS record or a paused queue. Wrangler deploys the
   [Worker and encoder](../../infra/video/wrangler.json) with both secrets. The first step
   stops, before anything changes, when one is missing, malformed or the same as the other. The job
   verifies the custom domain, an unsigned rejection, an authenticated status request
   for an unused ID and that the Worker has its playback key. This does not test encoding, nor
   whether Railway has the same playback key: play one [video on a climb](#opening-videos-on-a-climb)
   to see that. If certificate issuance takes longer than the probe window, confirm
   the custom domain is active and rerun the workflow. From here on every merge deploys what it changes.
4. After the job passes, set `HOSTED_BETA_USER_IDS` on Railway to a comma-separated
   snapshot of the tester account IDs and set `HOSTED_BETA_ENABLED=true`. Deploy the settings.
   Check that a tester receives `hostedBetaEnabled: true` over GraphQL and a non-tester
   receives `false`. An empty list, missing configuration or disabled switch denies access.
5. Install a native build containing `expo-video`. The app asks the server who may watch and post, and has no
   flag of its own. Older binaries without ExpoVideo hide the feature, including after an OTA update.
   From #9081 a store build is in every climber's share sheet for videos, so open posting to all first.

**Adding the playback key to a pilot that is running:**

1. Save `HOSTED_BETA_PLAYBACK_KEY` in GitHub `Production` and on Railway before the merge.
2. Merge. That deploys the backend and after it the Worker. In between, the old Worker turns down the links to
   videos on a climb. Posting and the pilot go on.
3. Wait for "Video server deployed" in the Discord deploy channel. Pilot links that are out end here, and the
   player asks for a new one on retry.
4. Ask `{ climbVideoAccess { canPost canWatch } }`. Both are false until the [flags](#opening-videos-on-a-climb) are
   on. Until then nothing shows whether Railway and the Worker have the same playback key, because the Worker signs the
   links of the pilot itself.

The other way around works too: a new Worker with an old backend serves the pilot.

### How the video server deploys

[Video Server Deploy](../../.github/workflows/deploy-hosted-beta.yml) starts after every
[Production Deploy](production-deploy.md) that succeeded. It ships the commit that run shipped, so **the backend is
always out first**. From the merge it takes as long as the production deploy, usually 12 to 40 minutes, and 5 more.
Before anything changes it runs the encoder's tests in the image it is about to ship. Nothing happens when the Worker
and the encoder are the same as in the last deploy that worked:

- Everything in `infra/video` counts, but for `encoder/test_encoder.py` and `.gitignore`. No other file of this repo
  ends up in the Worker or the encoder. The lockfile doesn't either.
- The workflow itself counts, because it holds the version of Wrangler.
- **ffmpeg doesn't count.** Every deploy installs the one that Debian has at that moment, also when only the Worker
  changed. For a security fix in ffmpeg, start a deploy by hand. Or it waits for the next change to the Worker.

`scripts/video-deploy-changes.ts` decides, and its test fails when the Worker starts to import something from
elsewhere.

| When | What follows |
|---|---|
| A production deploy fails or is cancelled | The video server waits. The next one that succeeds takes its changes along |
| A video deploy fails | Discord hears it. The old or the new version can be live. The backend, www and the app updates have their own run and go on. The next production deploy that succeeds tries again, whatever it contains, so a revert goes out as well |
| A secret is missing or wrong | The same, before anything changed. The log says which one |
| The encoder fails its tests | The same, before anything changed |
| Two deploys at once | The second waits for the first. None is dropped |
| Somebody presses **Re-run** on an old run | It stops when a newer run has succeeded. Start a new one instead |

**Deploying is safe at any time**, also while somebody uploads or a video is being encoded. The links stay good, and
where a video is up to is in storage, never only in memory. A Durable Object that is busy keeps its old code until it
has nothing to do, for
[up to 15 minutes](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)
(`max_delay` in `wrangler.json`), and then restarts. That is longer than an encode may take:

- **Uploading:** a part can get a 503 at that moment. The phone asks which parts are there and sends that one again.
- **Encoding:** a container
  [isn't replaced by a deploy](https://developers.cloudflare.com/containers/configuration/rollouts/), so one that is
  running can finish. Cloudflare doesn't promise it. An encode that is cut off comes back from the queue and starts over,
  which takes one of its [four attempts](#recovery-and-rollback).
- **Watching:** a request can fail once at that moment.

**What to keep in mind for a change to the Worker:**

- **The backend and the app update of the same merge are out before the Worker.** Expect about 15 minutes, and until the
  next deploy that works when this one fails. So both have to work with the old Worker. It answers 404 to what it
  doesn't know. At the start of a post that is final: the backend says `CLIMB_VIDEO_ID_REUSED` and the phone doesn't try
  again. When one of them needs something new, merge the Worker first and the rest after "Video server deployed".
- For up to 15 minutes the new Worker talks to Durable Objects with the old code. What `index.ts` and `media.ts`
  ask of `job.ts` has to work both ways. So does what `job.ts` stores, because the old code began the videos that
  are halfway.
- GitHub lets you merge while the encoder job is red. The deploy then stops at the same tests. What it doesn't try is an
  encode on Cloudflare.

**By hand:** **Run workflow** on `main` always deploys, and takes the newest commit. Check that its backend is out. You
need this after changing a secret. You also need it when the last production deploy was started by its watchdog,
because GitHub starts nothing after a run like that. Otherwise the next merge catches up. A deploy by hand doesn't wait
for Durable Objects that are busy, because they would go on signing links with the old secret. An encode that is running
starts over.

**To hold it**, run `gh workflow disable deploy-hosted-beta.yml`, and `gh workflow enable` to go on. The next production
deploy then takes along what was missed. Do this before you put an older version back in the Cloudflare dashboard, or the
next change to the Worker goes over it. **To go back for good**, revert on `main`.

A run that hangs at the approval gate of the `Production` environment holds up the ones after it, and nobody is told.
The [watchdog](production-deploy.md#the-watchdog) doesn't look at this workflow.

### Opening videos on a climb

Every step can wait as long as you like, and each can be taken back alone. Do the steps above first.

1. **Before anything opens.** The owner has approved the [rules](#the-rules), the terms and the privacy text on www.
   That text only speaks of reports on videos (`reports` under "Videos you post" in `marketing.json`), and needs a line
   about reports on a climber first. We keep the reason and the note, who sent it, the name and the picture's address as
   they saw them, and what the admin wrote. It goes with the reported account. When whoever sent it deletes theirs, it
   stays without their name.
   The app version that is in the stores can show the rules, report a video, report a climber (Google asks for that)
   and block a climber. The [store forms](#store-forms-a-proposal) are sent. The flags are off, or don't exist yet.
2. **Turn on `HOSTED_BETA_ENABLED`**, if the pilot hasn't already. That opens nothing on a climb. Check
   `{ climbVideoAccess { canPost canWatch rulesVersion } }`: false, false and the version on www.
3. **Watching, for testers.** Make a boolean flag `climb-video-watching` in PostHog that is on for a list of
   account ids (`distinct_id`). A static cohort works too, but misses testers who said no to analytics,
   because PostHog doesn't know them. Never by email or another property: anybody can set those on themselves.
   `canWatch` is true for a tester within a minute. If it stays false and the id is right, check the
   [playback key](#keys) on Railway.
4. **Posting, for testers.** The same with `climb-video-posting`. `canPost` is true within a minute. Have them post a
   video and **play it first**: that is the only check that Railway and the Worker have the same playback key. When a
   video that is live has no cover and doesn't play, the two differ. Then have them report, ask for another look and
   delete. Answer the reports in the queue.
5. **Watching, for everybody.** 100%, no conditions. From here people without an account can watch as well, and www
   starts to say how many videos a climb has. Comments
   open with it, so the app in the stores has to show, report and remove them first. Do this
   before posting, so that whoever posts can also see it.
   **Then purge the climb pages.** The count goes from 0 to the real number on every climb with a public video at
   once, and Cloudflare keeps those pages for up to 30 days with 0 on them. There is no tool that purges them all: the
   CI token has no `Zone.Cache Purge` scope ([cloudflare.md](cloudflare.md#public-catalogue-climb-html)). Do it by hand
   in the Cloudflare dashboard for boardsesh.com: Caching → Configuration → Purge Everything, or Custom Purge by the
   tag `climb-` plus the climb's lowercase uuid without hyphens. For one climb, the authenticated
   `POST /api/internal/revalidate-climb` on www (bearer `REVALIDATE_SECRET`, body `{ "climbUuid": "…" }`) does both
   the Next.js tag and the Cloudflare tag. What is missing is a script that lists the climbs with a video that
   somebody signed out may watch and calls that route for each. Turning watching off again needs no purge: pages with
   videos were never kept.
6. **Posting, for everybody.** 10%, then 50%, then 100%, with a day or more in between. Go on when
   [the numbers](#what-to-watch) are quiet.
7. **After 100%**, take the line "We're opening videos to a few climbers at a time" off the rules: `videoRules.opening`
   in `packages/web/app/(site)/video-rules/page.tsx` and in all six `marketing.json` files. The version of the rules
   stays the same.

Anything between 0 and 100% lets in a part of the accounts and nobody who is signed out.

### What to watch

Five counts go to PostHog from the backend, only in production. They say what happened, never to which video, on
which climb or by whom. The other three come from the phone, for a climber who agreed to analytics.

| Event | With | Ask yourself |
|---|---|---|
| `Climb Video Posted` | | Once per video, when its upload starts |
| `Climb Video Live` | | Should follow nearly every `Climb Video Posted`. The rest was deleted halfway or failed |
| `Climb Video Failed` | `reason` | `INTERNAL` or `TIMEOUT` is on us. `EXPIRED` is a phone that never came back. The others are clips the app should have refused |
| `Climb Video Reported` | `reason`, `hidVideo` | Reports against `Climb Video Live`. Every one needs an admin |
| `Climb Video Taken Down` | `reason` | Take-downs against reports |
| `Video Made Smaller` | `outcome`, `from_mb`, `to_mb`, `clip_seconds`, `took_ms` | Once per tap on Post for a [large video](#a-large-video) that needs a copy. One that goes up as it is over Wi-Fi is not counted, and neither is a copy that came out larger than the picked file. `failed` is a climber who could not post. `kept-original` waited for nothing. Many `stopped` with a high `took_ms` means that it takes too long |
| `Beta Video Opened` | `source`, `board_name`, `is_own` | Which screens lead to videos. Once each time they open the player from our own screens, never which video. `source` is `home_project_beta`, `home_fresh_beta`, `feed_card` (a session's card), `climb`, `logbook`, `profile`, `your_videos`, `notice` (a notification, or the message that their own is up) or `other`; `crew_ring` has no screen yet. Opening a link, coming back from a climb, one that is still open under the drawer, an admin at work and private attempts are not in it |
| `Video Swipe Timed` | `outcome`, `wait_ms`, `preloaded`, `metered` | The first swipe to a [next video](../product/video-swiping.md#the-next-video-loads-before-the-swipe), once at most each time the player is open. `played` with `preloaded` should be under 300 ms. Many without `preloaded` means that the next video starts to load too late. `left` and `failed` never played |

Next to those, at least once a day while a step is new:

- The admins' queue: how long the first video in it waits.
- Cloudflare: the oldest message in the encode queue, anything in `boardsesh-beta-failures`, and the size of the
  two buckets.
- Backend warnings with `[HostedBeta]`. One of them says that PostHog doesn't answer.

### How to go back

| You want to stop | Do this | Done in |
|---|---|---|
| New videos | Turn `climb-video-posting` off in PostHog | A minute |
| Watching | Turn `climb-video-watching` off in PostHog | A minute for lists and new links. **Links that are out play on for up to two hours**. Climbers lose the list of their own videos too, so expect [emails](#somebody-asks-us-to-delete-a-video) |
| Comments on videos | Only together with watching. For one climber `setClimbVideoPosting` stops both posting and comments | A minute |
| Any of these, while PostHog is down or wrong | `climb-video-posting=false` or `climb-video-watching=false` in `FEATURE_FLAG_OVERRIDES` | A restart of the backend |
| All of them, and the pilot | `HOSTED_BETA_ENABLED=false` | A restart of the backend |
| One climber | `setClimbVideoPosting` | At once |
| One video, with its links | Report it, then take it down in the queue | At once |
| Every link that is out | [A new playback key](#recovery-and-rollback) | One run of [the deploy workflow](#how-the-video-server-deploys) by hand |
| Uploads that are halfway | [A new service token](#recovery-and-rollback) | The same |

Turning a switch off deletes nothing.

**When PostHog is down and videos should stay up**, a flag that was at 100% can go in `FEATURE_FLAG_OVERRIDES` by its
name alone, such as `climb-video-watching`. Take it out afterwards. **Never do that for a flag that is on for testers or
for a percentage.** The override opens it for every account, and watching for people who are signed out too, and www
starts to show how many videos a climb has. Leave that one off until PostHog answers.

### Somebody asks us to delete a video

The rules on www say to write to `legal@boardsesh.com` when a climber can't find their video in the app.

1. Check that the mail comes from the address of the account that posted the video.
2. Set `user_id` to `NULL` on its row in `hosted_beta_videos`. That is what deleting in the app does too. Nobody can
   get a link to it from then on, and the cleanup job deletes the files and the row within minutes.
3. Answer the mail.

### Store forms: a proposal

**Not sent, and not approved.** What has to change in the two store forms before posting opens to anybody outside
the test groups. The inventory of today is in
[app-store-metadata.md](../../app-stores/apple/app-store-metadata.md#app-privacy---data-collection-labels) and
[play-store-metadata.md](../../app-stores/google/play-store-metadata.md#data-safety-form). Update those two and
the submission guides next to them when the forms go out.

**Apple, App Privacy.** For every row: linked to the user yes, used for tracking no.

| Data type | Answer | Purpose | Why |
|---|---|---|---|
| User Content: Photos or Videos | Yes, already declared for photos | App Functionality | The videos and their covers |
| User Content: Audio Data | **Yes, new** | App Functionality | The sound of a video, unless the climber turns it off |
| User Content: Other User Content | Yes, already declared | App Functionality | Reports, notes with a report and requests for another look |
| Identifiers: User ID | Yes, already declared | App Functionality | Who posted, who reported, who agreed to the rules |
| Location: Precise Location | Yes, already declared | App Functionality | The file a phone sends can say where it was filmed. We don't read it, and it is deleted within about a week |
| Usage Data: Product Interaction | Yes, already declared for analytics. **Add App Functionality** | App Functionality, Analytics | Which videos somebody watched, so the feed can show new ones. How they watched only after they allowed analytics |

**Apple, age rating.** User-Generated Content: **Yes**. Messaging and Chat: no change for videos. Social Media:
no change for videos, which are shown on a climb and a climber's profile and not in a feed. That answer can put the
rating at 13+, so check it against the activity feed that the app already has. No parental controls and no age
assurance.

**Google, Data safety.**

| Data type | Collected | Shared | Processed ephemerally | Required | Purpose |
|---|---|---|---|---|---|
| Photos and videos: Videos | **Yes, new** | No | No | Optional | App functionality. Fraud prevention, security, and compliance |
| Audio files: Voice or sound recordings | **Yes, new** | No | No | Optional | App functionality. Fraud prevention, security, and compliance |
| App activity: Other user-generated content | Yes, already declared | No | No | Optional | App functionality. Add: Fraud prevention, security, and compliance |
| Personal info: User IDs | Yes, already declared | No | No | Required | App functionality, Account management |
| Location: Precise location | Yes, already declared | No | No | Optional | App functionality |
| App activity: App interactions | Yes, already declared for analytics | No | No | Optional | Analytics. Add: App functionality, for which videos somebody watched |

- Shared is "No" because Cloudflare works for us as a service provider, and other climbers see a video because
  its climber posts it. Google leaves both out of "shared".
- Encrypted in transit: Yes. A way to ask for deletion: Yes, in the app per video, by email, and with the account.
- The second purpose is there because admins watch videos that are reported.
- **To decide by the owner:** once what somebody watched changes which videos they see, both stores have a purpose with
  that name. Apple calls it Product Personalization, Google Personalization. Add it to Product Interaction and to App
  interactions then, or right away.
- App interactions is optional: Settings › Videos has a switch for it and a way to clear it.

**Google, content rating.** Users can interact or exchange content: **Yes**, with moderation, reporting and blocking.
The line in the submission guide that says there is no unmoderated user-to-user communication no longer covers it.

**Google, child safety standards** apply to social and dating apps and to random chat. Boardsesh is in none of those
categories. The rules on www forbid harm to children by name, so the page is there if that changes.

**What both stores want for content from users**, by [Apple 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)
and [Google's policy](https://support.google.com/googleplay/android-developer/answer/9876937):

| They want | We have |
|---|---|
| Rules that people agree to before they post | Yes, see [The rules](#the-rules) |
| A way to report a video, and somebody who answers | Yes, see [video-moderation.md](../product/video-moderation.md). The page on www promises no time |
| Google: a way to report a person | Yes, in the ⋯ on their profile and on their video, see [climber-reports.md](../product/climber-reports.md). Google wants to see "in-app functionality to report users and content, and to block users". Don't open posting to everybody before that is in the stores |
| A way to block somebody | In the backend since #9075, in the app with #9077. Don't open posting to everybody before that is in the stores |
| Contact details | Yes, `legal@boardsesh.com` |
| Apple: a filter for what gets posted | **No.** Nothing looks at a video before it is up. We have the rules, reports that hide a video at once, and a stop for a climber. Apple can ask for more |

The owner decides about the filter, the one that is missing, before step 6 of
[Opening videos on a climb](#opening-videos-on-a-climb).

**Review notes, both stores.** Rules: `https://www.boardsesh.com/video-rules`. Contact for reports:
`legal@boardsesh.com`, on that page and on `/legal`. A reviewer needs an account that both switches are on for.

### Phone checks

1. With an account that may not watch or post, check a climb's Beta Videos and its **+**, the profile shelf and
   See all. They show links and add links, as before.
2. Enable one tester. Pick a video that was filmed sideways: it opens in Crop. Move it, zoom in, tap Done and post it.
   What plays on the climb is the part that Crop showed. Do the same with one in HDR. Then post a portrait video larger than 8 MiB. Leave the app and come back, and follow its card until it is live.
3. Post a video over 250 MB, trimmed. The screen closes, and Your videos has a row for it on top. Open that and
   stop it once. Post it again, go to another app once, then let it finish. The cover on the climb is the middle of the trim. Share it to
   Instagram from its page as well. Post one of 150 MB over Wi-Fi: it starts to go up at once.
4. Watch it on iOS and Android: rotation, sound with music playing, seeking, going to another app and back.
   Leave it paused for more than two hours, then press play.
5. As another climber, compare it with a try. Cancel once during the download.
6. Switch accounts while it plays, and check that the player closes. Check a wall whose access was taken
   back too.
7. Post from a log on a gym board, and check the details for the log and the board before posting and the line under the name after. As
   another climber, check that a home wall shows only its type. Change the board from ⋯, then leave it out.
8. Post from a log that only you can see: the page says "Only you can watch" before and after. Post a video of today
   without a log: one new log is in the logbook, also after a double tap on Post. Put it on another log from ⋯, and
   delete that log both with and without a signal. Post one with a new log in airplane mode: once back online both come in.
9. As its owner, delete it and verify that playback files disappear from R2.
10. As another climber, report one for "Something else". It leaves the climb, the profile and See all at once.
    As an admin, take it down from Moderation → Reported videos. Its climber gets the notice and the reason.
11. Report the climber of another video: ⋯ › Report, under Report video. The video stays, stopped where it was, and
    goes on with Play. As an admin, answer it from Moderation → Reported climbers. Whoever sent it hears that we looked.
12. Block its climber from the player. Their videos, comments and logs are gone from every open screen, and
    their profile offers Unblock. The ⋯ there still has Report, and its sheet has no Also block.

On an iPhone with iOS 26, notifications on:

13. Post a cropped video and lock the phone while it is made ready. The card says "Getting your video ready".
    Unlock: the copy starts over, then goes up.
14. Post a large video and lock the phone during the upload. The card counts the percent, and the notification
    names the climb once it is live.
15. Queue three sends from Your videos and lock the phone. The card says "Getting 2 of 3 ready", then "Posting 3 of 3".
16. Tap Cancel in the card during an upload. The video stays on the list and goes on once Boardsesh is open.
17. Swipe Boardsesh away during an upload. The card goes. The next start picks the video up.
18. On a phone below iOS 26, do 13 and 14. No card, and the same as before.
19. Start a large video on Wi-Fi, lock the phone, turn Wi-Fi off. Unlock: Boardsesh asks about mobile data.
20. Force-quit during an upload, then open Boardsesh. No card until you post, or leave the app and come back.

On a phone with Android 14 or later, notifications on:

21. Post a large video and press Home during the upload. The notification counts up, and says the climb once it is live.
22. Lock the phone during the upload. It goes on; unlock and Your videos shows it further on.
23. Post a cropped video and press Home while it is made ready. The copy goes on, then the upload.
24. Swipe Boardsesh away from Recents during an upload. Open it again: the video carries on.
25. Tap Stop for Boardsesh in the task manager during an upload. Open it again: the video carries on.
26. Start a large video on Wi-Fi, press Home, turn Wi-Fi off with mobile data on. Nothing more goes up. Open Boardsesh:
    it asks about mobile data.
27. Turn notifications off for Boardsesh and post a large video, then press Home. No notification; it still goes up.
28. On Android 13, press Home during an upload. No notification, and the upload pauses until you are back.
29. Turn on airplane mode, post a cropped video, press Home. No notification; the row says "Keep Boardsesh open."
30. Post a cropped video, press Home, turn off Wi-Fi and data while it is made ready. The notification goes.
31. In Settings › Notifications for Boardsesh, the category reads "Video posts".

With `native-video-upload` on, after two starts of the app:

32. iPhone: post three videos on Wi-Fi, lock the phone, wait ten minutes. Open Boardsesh: they went on, one after the other.
33. iPhone: swipe Boardsesh away during an upload. Open it again: the video goes on where it was.
34. Android 14 or later: swipe Boardsesh away during an upload. The notification stays and counts up. Open it: posted.
35. On mobile data, choose Wait for Wi-Fi and press Home. The phone's own counter for Boardsesh shows no mobile data. Turn
    Wi-Fi on without opening the app: it goes up.
36. Discard a video from its row during an upload. The notification goes, and nothing more goes up.
37. Sign out during an upload and sign in as somebody else. Nothing of the first video shows or goes up.
38. Turn the flag off during an upload and start twice. That video still finishes, and the next goes the old way.
39. Turn on airplane mode for five minutes during an upload with the app closed, ten on Android. Turn it off: the upload
    goes on. On an iPhone that can take a while.
40. iPhone: press Home during an upload and open large games until the system has closed Boardsesh. Don't open it. The video
    still gets on the climb.
41. iPhone: sign out during an upload. The app's `Application Support/video-upload` folder is empty.
42. iPhone with less than 160 MB free: a large video fails with "phone full" before it starts. Make room, tap Try again.
43. iPhone: restart it during an upload and don't unlock it for some minutes. Unlock it and open Boardsesh: it goes on.
44. Android 14 and 16: the upload's notification is there at once, also when you press Home right after you tap Post.
45. Android: leave Wi-Fi in the middle of an upload that may only use Wi-Fi. It stops at once, and goes on back on Wi-Fi.
46. Android: tap Stop for Boardsesh in the task manager. The row then says it needs the app. Open it: it goes on.
47. Android: restart the phone during an upload. After you unlock it, it goes on without the app being opened.
48. Android 13 or earlier: close the app during an upload of more than ten minutes. It goes on after each ten minutes.
49. iPhone on a hotspot, or on Wi-Fi with Low Data Mode on: post a video that may only use Wi-Fi. The row says it waits for
    Wi-Fi. Go to other Wi-Fi, or turn Low Data Mode off: it goes up and the row says so.
50. With `long-tasks` on too, post a video with a cut and press Home. The card is there while the copy is made. Then it goes, on Android
    for the upload's own notification. When it is up there is one message at most.

### Picture quality and cost

`vp run video:bench -- <folder>` runs the encoder's own profile on a folder of local clips and prints
one table. It scores each size against the source with [VMAF](https://github.com/Netflix/vmaf), where 100 is
the source and about 93 is hard to tell from it on a phone. It also prints the bit rate, the CPU time to encode
and what that time and those bytes cost at Cloudflare's prices. It needs an FFmpeg with `libvmaf`, which
Homebrew's has. The code is `infra/video/encoder/bench.py`.

- **Which clips.** Only SDR clips of 1080p or more. A clip in HDR has no source to compare with, because the
  encoder changes its colours. From a long clip it takes the first minute. `--count` and `--seed` choose how
  many and which.
- **Private footage.** The clips are read where they are. Encodes go to `~/.cache/boardsesh/video-bench` and
  are deleted after each clip, also when the run is stopped. The table has totals only: no name, path or
  picture of a clip. Never commit or upload the clips themselves.
- **Each size is scored at the size of the largest one**, as a phone shows it, and at its own frame rate. So a
  size at 30 fps is not marked down for a source at 60.
- **Time is CPU time on this machine**, on all cores together, so other work on the machine doesn't change it.
  A Mac's core is several times faster than a vCPU of the container, so the cost of encoding in the table is a
  lower limit. Bytes are exact.

The target is a mean of 93 or more on the 1080 size.

The measured totals are kept with the research evidence: [hosted video quality and cost, 27 December 2026](https://github.com/boardsesh/boardsesh-science/blob/e8f1469ee6493a9a9c0a0c94d29d7ec2ba016c4c/evidence/hosted-video-quality-2026-12-27/README.md).
Put new measurements there, not in this file.

What they led to:

- **Both kinds of camera original meet the target now**, phone clips at 30 fps and 3K clips at 60 fps. Storage
  rises by up to half, and encoding takes about twice the CPU time at 30 fps.
- **A heavy source**, over 1080 at 50 or 60 fps, keeps the quick preset and gets its quality from bits
  (`HEAVY_PRESET` and the last column of `PROFILES`). The slower presets scored a little higher but took up to
  2.5 times the CPU time, and a video that runs out of the seven minutes is lost. #9386 is to time these in
  the container.

## Recovery and rollback

Which switch stops what is in [How to go back](#how-to-go-back). `HOSTED_BETA_ENABLED` is the one that denies
all new uploads, fresh upload links and playback grants in one go, of the pilot too.
The app goes by the server's answer, so the controls go the next time it asks, and an app without a signal keeps
them until then. Links to watch that are out still work: up to two hours for a video on a climb, five minutes for a pilot clip. Keep the Worker, both secrets and the
backend cleanup job running so queued work can finish, account erasure still works and a video that is
taken down stays down. Deleting, reporting and the admins' queue don't ask for the rollout switches.

**The switch does not stop an upload whose links are out.** The Worker completes and encodes it
without asking the backend, until a day after it began. The same goes when `climb-video-posting`
is turned off, for them or for everybody, and for a climber who is stopped by an admin or loses access to the climb
halfway. To stop those too:

- For one video, delete it.
- For all of them, change `HOSTED_BETA_SERVICE_TOKEN` on the Worker, with a deploy by hand, and on the backend. Every link to
  send a part ends at once, and so do those of the encoder, which tries again. Until both have the
  new token, posting answers `CLIMB_VIDEO_BUSY` and removals wait. Links to watch go on.

**To end every link to watch at once**, change `HOSTED_BETA_PLAYBACK_KEY` in GitHub `Production`, run
**Video Server Deploy** by hand, then change it on Railway. The links end when the Worker has the new
key. A deploy that starts by itself takes a changed secret along too, so don't leave one on GitHub for later. Nobody can watch until the backend has it too. Uploads and removals go on. Do the same when the
key may have leaked. For one video, delete it.

**Rolling the backend back** below a version that added a field to `ClimbVideo` breaks every list of videos and
the admins' queue in apps that already ask for it (`board`, `layoutId`, `likeCount` and `wallSize` so far). Fix it forward, or roll
the app update back first and the backend after it. Below the version that added a type of notice, as
`comment_on_climb_video`, it breaks the whole inbox of everybody who has one. Fix it forward. The app's inbox also asks for `commentUuid` and
`parentCommentUuid`, so below the version that has those it breaks for everybody. And the app sends
`canShowVideoRules` with every comment on a log, so below the version that knows it those comments fail.
Below the version with `size_id`, putting a board on a video that has a size fails on the check, because that
backend doesn't take the size off. The same goes for the seconds in which an old instance finishes during a deploy.

**Never roll the backend back below `e4f5d47e7271`** (#9298, 26 December 2026), whatever is wrong. Fix it forward.
A video on a log has no audience of its own: its row is deleted when it goes on the log. The older backend looks
for that row only, so it **shows videos for "Only me" and for followers to everybody**, in the lists, the feed and by
their links. If there is no other way, set `HOSTED_BETA_ENABLED` to `false` first and leave it off until the newer
backend is back. During a deploy over that version the same goes for the seconds in which the old instance finishes its
requests, and the links it gives out in them last up to two hours.

- Check queue age and `boardsesh-beta-failures` for infrastructure errors. Each job gets
  at most four encode attempts. A 12-minute alarm recovers lost work. Input the encoder
  rejects fails immediately, including a clip that takes too long to encode. Verify the
  Worker and image, then ask the tester to replace a failed clip.
- The backend ends unfinished uploads after 24 hours. The Worker aborts them itself after 25,
  in case the backend could not. It sweeps sources and unused renditions one day after
  processing. The backend rechecks a pilot clip in processing after an hour and
  marks failed uploads for removal after seven days. Its cleanup job runs every minute, and
  only calls the Worker when there is something to finish, hide, show or remove.
- Owner deletion, account erasure, climb deletion and thirty days of being taken down detach the
  database row. Cleanup retries until Cloudflare confirms removal. The Durable Object retains a
  deletion marker and runs a second sweep for late writes. If R2 is unavailable, the sweep retries
  every five minutes. Check backend `[HostedBeta]` warnings if rows linger.
- Watch container runtime, backlog, R2 bytes and operations during the pilot. The
  [instance](https://developers.cloudflare.com/containers/platform/limits/) is `standard-4`
  with 4 vCPUs and 12 GiB. Each attempt has a ten-minute request timeout. Inside it the
  encoder allows 90 seconds for the download and seven minutes for encoding. A slow transfer
  is retried. In CI, on two CPUs, a minute of 4K 30 fps HDR encoded in 107 seconds and
  36 seconds at 60 fps in 112. Those two times are from before 27 December 2026, on two CPUs and a quicker,
  rougher setting of the encoder. The setting since then took about twice the CPU time on a Mac at 30 fps, and has
  not been timed on Cloudflare. That gives no guarantee of live throughput or monthly spend.

## Local verification

```sh
vp run typecheck:video-worker
vp test run --project scripts scripts/__tests__/hosted-beta-worker scripts/cloudflare-apply.test.ts scripts/hosted-beta-deploy.test.ts scripts/__tests__/video-deploy-changes.test.ts scripts/dev-video.test.ts --reporter=agent
vp test run --project backend hosted-beta.test.ts climb-video --reporter=agent
vp test run --project mobile video-post climb-videos video-player video-review user-reports user-blocks video-notice --reporter=agent
vp exec python3 -B -m unittest discover -s infra/video/encoder -v
```

On the native release branch, also run `vp test run --project mobile hosted-beta --reporter=agent`.

`climb-video-viewers.test.ts` holds the table of who may watch, for every kind of viewer.
The `climb-video-log*.test.ts` are about the log a video is on: posting, deleting, the cleanup job, the one audience, and
every way to a video while its log is closed.
`climb-video-switches.test.ts` turns every switch on and off, with PostHog down too, and asks each way to a video.
`climb-video-rules.test.ts` and `climb-video-counts.test.ts` are about the rules and the five counts.
The four `climb-video-watch*.test.ts` are about what a climber watched, and the three `climb-video-feed*.test.ts`
about the feed. The tests of
reports, the queue and take-downs are listed in [video-moderation.md](../product/video-moderation.md#where-it-is).
`hosted-beta-worker-play.test.ts` signs links with the backend's own code and opens them with the
Worker's. The Worker tests simulate bindings and container transfers. The Python tests exercise
FFmpeg and ffprobe. The [encoder CI job](../../.github/workflows/hosted-beta-video.yml)
runs those tests in the deployed image using synthetic footage with networking disabled.
The image has FFmpeg 7.1, which fails on some filter orders a newer local FFmpeg accepts, and
Homebrew's FFmpeg skips the HDR test. Trust the CI job over a local pass.
