# Private beta videos

The pilot starts **off**. A signed-in climber on a supported iOS or Android build can open
**Add beta video → Your private videos** on a climb, select a portrait clip, watch it after processing and delete it.
The clip belongs to its uploader. Uploading never logs a tick, publishes a beta link or
adds a clip to a feed. Existing links and the web experience keep working.

## How the pilot works

1. GraphQL in `packages/backend` checks authentication, rollout access and climb visibility.
   Table `hosted_beta_videos` stores the owner, climb, angle, mirror setting, byte count,
   status and cleanup deadline in Postgres. Media and signed URLs stay out of Postgres.
2. The phone sends 8 MiB parts through the Worker straight to multipart R2 storage.
   The Worker checks each part's expected length. Upload grants last 24 hours.
   Resume requests fresh grants and keeps completed ETags while the private video list remains open.
   After leaving the list, delete an incomplete upload and start again.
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
   Retry playback to refresh an expired URL.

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
  Portrait, landscape and square all work.
- Every size has a keyframe each second and a constant 30 fps. A source of 48 fps or more
  keeps 60 fps on its largest size.
- The MP4s hold the same encoded video as the HLS segments. There is no second encode.
- A full minute at 1080 makes 53 files and about 108 MiB. One file may be up to 64 MiB.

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
| `unreadable` | Broken, not MP4 or MOV, not H.264 or HEVC, under 128 pixels, stretched pixels or over 480 fps |
| `no_video` | No video track, or a cut with no picture in it |
| `timeout` | Seven minutes of encoding were not enough. Another attempt would not be either |
| `internal` | Four attempts failed, or the stored upload had the wrong size |

### Videos on a climb

`postClimbVideo` posts a video to a climb, where everyone who can open the climb may watch it. It
shares the table, the Worker and the encoder with the pilot. No app screen uses it yet. A row with
`posted_at` is a video on a climb. A row without it is a pilot clip. Only `postClimbVideo` sets
`posted_at`, and only on a row it creates, so a private clip never becomes public. The pilot screens
leave posted videos out.

1. The phone makes the id and sends the same input every time. A lost reply, two calls at once or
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

### Switches

Videos on a climb have two PostHog flags and one environment variable above them. Everything is off until
somebody turns it on, and off again when there is no answer.

| Switch | Decides |
|---|---|
| `HOSTED_BETA_ENABLED` | Both, for everybody, and the pilot too. Anything but `true` is off, whatever the flags say |
| `climb-video-posting` | Who can post. Asked on every `postClimbVideo`, also for a video that is halfway |
| `climb-video-watching` | Who can watch. Asked on every list and for every playback link |

The backend asks two questions (`packages/backend/src/services/hosted-beta/switches.ts`):

1. **Is it on for everyone?** One answer for the whole service, about a fixed id. That id is the last one a
   rollout reaches, past 99.999%, so 50% or 99% is never "everyone".
2. If not, **is it on for this account?** That is how testers get in, by their `users.id`.

- **Signed out, only the first question counts.** Somebody without an account can watch when the watching
  flag is at 100% without conditions, and never before. Private accounts and private spray walls stay closed to
  them then too, see the table below. Nobody posts without an account.
- An answer is kept for up to a minute, per question and per backend process. So **a flag that is turned off is
  off everywhere within a minute**.
- When PostHog doesn't answer, "on for everyone" holds for one more minute and is off after that. Testers are
  off within the minute. Videos come back by themselves with PostHog.
- `FEATURE_FLAG_OVERRIDES` on the backend goes before PostHog. `climb-video-posting=false` stops posting and
  `climb-video-watching=false` stops watching, for everybody. Without `=false` the name opens it for everybody,
  signed out too. A change needs a restart of the backend, not new code.
- At 100% a condition that leaves somebody out does nothing, because the first question is yes for everybody. Stop
  one climber posting with [`setClimbVideoPosting`](../product/video-moderation.md#for-admins).

**These never ask for a switch**, so they work with everything off: `deleteClimbVideo`, `reportClimbVideo`,
`appealClimbVideo`, `removeClimbVideoFromWall`, the admins' queue and its links, `acceptClimbVideoRules`,
deleting an account and the cleanup job. With watching off, climbers don't see their own videos in a list
either. They can still delete the ones their phone knows, or delete their account. For any other the rules on www
say to [write to us](#somebody-asks-us-to-delete-a-video).

A phone can't tell a switch that is off from any other `CLIMB_VIDEO_UNAVAILABLE`.

### The rules

Before a first video a climber agrees to the rules on
[www.boardsesh.com/video-rules](https://www.boardsesh.com/video-rules). Google Play wants that before anybody
can post.

- `CLIMB_VIDEO_RULES_VERSION` in `packages/shared-schema/src/climb-video-rules.ts` is the version that counts.
  The app shows the rules and sends that number with `acceptClimbVideoRules`. Any other number fails with
  `CLIMB_VIDEO_RULES`, so nobody agrees to a text they didn't see.
- `climb_video_rules_acceptances` keeps the account, the version and the time. Agreeing twice keeps the first
  time. The rows go with the account.
- **To change the rules**, change the text in all languages. Raise the version in the same change when climbers
  have to agree to something new, and everybody is asked again before their next video. A better word doesn't
  need that.
- A video that the server already has can go on under the version of its day.

### Limits

Per account. The numbers are in `packages/backend/src/graphql/resolvers/climb-videos/mutations.ts`.

| Limit | Why |
|---|---|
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

### Watching videos on a climb

`climbVideos` lists the videos on a climb, `userVideos` those of one climber, and
`climbVideoPlayback` gives the links to one. With the watching switch off, the lists are empty and there are
no links. Beta links, `betaLinks` and the pilot screens are not affected.

One condition decides who may watch, for the lists and for the links: `climbVideoWatchableCondition`
in `packages/db/src/queries/climb-videos.ts`. Every new way to a video has to ask it.

| Video | Who may watch |
|---|---|
| Of a normal account | Everyone who can open the climb |
| Of a private account | Approved followers |
| On a private spray wall | People who can see the wall. That goes for the climber too: after losing the wall they still find the video in their list, without the name and the grade of the climb, to delete it |
| On a climb that is hidden, unlisted, a draft or withdrawn | Its climber. On a spray wall, drafts are shared with everyone who can see the wall |
| Being checked or taken down (`hidden_at`) | Its climber. Admins see it in their queue only |
| Reported by the viewer | Everyone else as above. Never again the climber who reported it |
| Unfinished or failed | Nobody. Its climber sees the row |
| A pilot clip (no `posted_at`), or the account is gone | Nobody, through these queries |

- Each check runs when the list or the link is asked for. A change of the climb, the wall, the account
  or a follower counts from then on. **Links that are out keep working until they end**, at most two
  hours, except after a delete or a take-down.
- `climbVideoPlayback` gives the same `CLIMB_VIDEO_UNAVAILABLE` for a video that is private, one that
  failed and one that never was.
- A list is one database query. The backend signs the links itself, so no list and no link waits for
  the Worker.
- The two lists together answer 300 times a minute, and `climbVideoPlayback` 120 times. That is per account, or per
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

**An audience per video** is not there yet. The condition does read `content_privacy` for the type
`beta` with the id of the video as its key, and `followers` and `only_me` work. No client can write
such a row. What is still missing:

1. `contentOwner` in `packages/backend/src/graphql/resolvers/privacy` has to find the owner of a
   video by its id. It knows beta links only.
2. The row has to go when its video goes.
3. A smaller audience has to end links that are out. Today they last up to two hours.
4. The app needs a place to choose it.

The camera sign in the logbook and the **Beta videos** filter for climbs count beta links, not these
videos.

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
- Portrait MP4 or MOV, H.264 or HEVC, up to 60 seconds and 250 MiB. Trim before selecting.
  The pilot screens set the portrait and 60-second limits. The encoder accepts more.
- Playback starts muted. The native player handles seeking and sound.
- Manage all private videos from any accessible climb to remove an incomplete clip or a
  clip on a wall whose access has changed. Losing access prevents new playback grants.

## How the phone keeps an upload going

`packages/mobile/src/lib/video-post/` holds the queue for posting a video to a climb. It is built
ahead of its screen (#9072), so nothing in the app adds to it yet. The private list above still
uploads its own way.

- The queue is one saved record per account and one copy of each video, in the app's documents
  folder. It sends one video at a time, in the order they were posted. The upload links are never saved.
- The phone makes the video's id and asks `postClimbVideo` with it. The same request again answers
  which parts arrived, with fresh links. That one request covers a lost answer, an app that was
  closed and links that ran out. The server finishes the upload itself when the last part lands.
- **iPhone:** every part that is left is written to a file and handed to the system at once, so it
  carries on while the climber is in another app. Swiping Boardsesh away stops it until the next
  start. After a restart only the server knows which parts landed, so the queue asks, and waits
  while the number still grows. After 15 seconds without a new part it sends two parts itself. If
  only those two land, the system has stopped and the queue sends the rest. If others land too, it
  leaves the system to it and looks again after twice as long.
- **Android:** nothing runs in the background. The upload pauses, two parts at a time, and carries on
  when the app is back on screen.
- **Mobile data:** with over 50 MiB left to send, the climber is asked first. After "Wait for Wi-Fi"
  an iPhone gets no parts to send alone, because it would finish them over mobile data. Only what
  the server confirmed counts as sent. Android also counts a hotspot as mobile data. On an iPhone
  the network library does not tell a hotspot from other Wi-Fi, so there it goes without asking.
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
3. Sign in as `test@boardsesh.com` / `test`. For the pilot's own screens on another local account,
   restart step 1 with `-- --user <user id>`. Videos on a climb are open to every local account, because
   `backend.env` turns both [switches](#switches) on with `FEATURE_FLAG_OVERRIDES`.
4. Turn on **Private beta videos** in **Settings → Developer → Feature Flags**, open a climb,
   then tap **+** on **Beta Videos**.

The app must be a build that includes `expo-video`. Clips, the certificate and both secrets
stay in `.boardsesh/video`, which git ignores. Delete that folder to start clean. Local settings
come from `infra/video/wrangler.json` and `infra/video/encoder/Dockerfile` on every start, so
restart after changing either.

A clip stuck on **Preparing your video…** means the encoder could not reach the Worker. Check
the `dev:video` output for `Encoder unavailable`.

## Rollout

**Deploy the backend first.** Leave `HOSTED_BETA_ENABLED` unset or false. No new
secret or mobile release is required for this step.
The [production workflow](../../.github/workflows/production-deploy.yml) runs database
migrations before deploying the Railway backend. The Cloudflare job applies the bucket
definitions with the existing Production account ID and API token. The
[encoder workflow](../../.github/workflows/hosted-beta-video.yml) only builds and tests
the image on pull requests. A merge leaves the video Worker and encoder undeployed.

Before activating the pilot, check the following on the deployed revision.

1. Confirm migration `0390_hosted_beta_videos` and the Railway deployment succeeded.
   Check that the cleanup job registered and that a signed-in query for
   `{ hostedBetaEnabled }` returns `false`.
2. Check the Cloudflare log for `skipping R2 buckets`. A missing account ID or
   missing R2 permissions can leave that job green. Verify `boardsesh-beta-sources`
   and `boardsesh-beta-playback` exist and neither has a custom domain or public
   r2.dev access. The source bucket expires completed objects under `uploads/`
   after seven days as a backstop.

**Activate separately.** The pilot needs [two shared secrets](#keys), three ordinary backend
settings and a mobile flag. Keep the Cloudflare deployment token separate. No R2 credentials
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
3. Run [Deploy private beta videos](../../.github/workflows/deploy-hosted-beta.yml) from
   Actions on `main`. The job checks both private buckets and the hostname, applies and
   verifies the seven-day expiry, and creates missing queues. It stops on a conflicting
   DNS record or a paused queue. Wrangler deploys the
   [Worker and encoder](../../infra/video/wrangler.json) with both secrets. The first step
   stops, before anything changes, when one is missing, malformed or the same as the other. The job
   verifies the custom domain, an unsigned rejection, an authenticated status request
   for an unused ID and that the Worker has its playback key. This does not test encoding, nor
   whether Railway has the same playback key: play one [video on a climb](#opening-videos-on-a-climb)
   to see that. Repeat this workflow for Worker or encoder changes. If certificate issuance takes longer than the probe window, confirm
   the custom domain is active and rerun the workflow.
   When a change touches the Worker and the backend, run this right after the merge, because
   it runs on `main` only and the merge deploys the backend.
4. After the job passes, set `HOSTED_BETA_USER_IDS` on Railway to a comma-separated
   snapshot of the tester account IDs and set `HOSTED_BETA_ENABLED=true`. Deploy the settings.
   Check that a tester receives `hostedBetaEnabled: true` over GraphQL and a non-tester
   receives `false`. An empty list, missing configuration or disabled switch denies access.
5. Install a native build containing `expo-video`. Enable the default-off `hosted-beta`
   PostHog flag for the same testers. Refresh both lists when membership changes.
   Older binaries without ExpoVideo hide the feature, including after an OTA update.

**Adding the playback key to a pilot that is running:**

1. Save `HOSTED_BETA_PLAYBACK_KEY` in GitHub `Production` and on Railway before the merge.
2. Merge. That deploys the backend. Until step 3 the old Worker turns down the links to videos on a
   climb. Posting and the pilot go on.
3. Run **Deploy private beta videos** from `main`. Pilot links that are out end here, and the player
   asks for a new one on retry.
4. Ask `{ climbVideoAccess { canPost canWatch } }`. Both are false until the [flags](#opening-videos-on-a-climb) are
   on. Until then nothing shows whether Railway and the Worker have the same playback key, because the Worker signs the
   links of the pilot itself.

The other way around works too: a new Worker with an old backend serves the pilot.

### Opening videos on a climb

Every step can wait as long as you like, and each can be taken back alone. Do the steps above first.

1. **Before anything opens.** The owner has approved the [rules](#the-rules), the terms and the privacy text on www.
   The app version that is in the stores can show the rules, report a video and block a climber. It can't report a
   climber yet, which Google asks for (#9121): the owner has decided whether that can wait. The
   [store forms](#store-forms-a-proposal) are sent. Both flags are off, or don't exist yet.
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
5. **Watching, for everybody.** 100%, no conditions. From here people without an account can watch as well. Do this
   before posting, so that whoever posts can also see it.
6. **Posting, for everybody.** 10%, then 50%, then 100%, with a day or more in between. Go on when
   [the numbers](#what-to-watch) are quiet.
7. **After 100%**, take the line "We're opening videos to a few climbers at a time" off the rules: `videoRules.opening`
   in `packages/web/app/(site)/video-rules/page.tsx` and in all six `marketing.json` files. The version of the rules
   stays the same.

Anything between 0 and 100% lets in a part of the accounts and nobody who is signed out.

### What to watch

Five counts go to PostHog, only in production. They say what happened, never to which video, on which climb or by
whom.

| Event | With | Ask yourself |
|---|---|---|
| `Climb Video Posted` | | Once per video, when its upload starts |
| `Climb Video Live` | | Should follow nearly every `Climb Video Posted`. The rest was deleted halfway or failed |
| `Climb Video Failed` | `reason` | `INTERNAL` or `TIMEOUT` is on us. `EXPIRED` is a phone that never came back. The others are clips the app should have refused |
| `Climb Video Reported` | `reason`, `hidVideo` | Reports against `Climb Video Live`. Every one needs an admin |
| `Climb Video Taken Down` | `reason` | Take-downs against reports |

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
| Either, while PostHog is down or wrong | `climb-video-posting=false` or `climb-video-watching=false` in `FEATURE_FLAG_OVERRIDES` | A restart of the backend |
| Both, and the pilot | `HOSTED_BETA_ENABLED=false` | A restart of the backend |
| One climber | `setClimbVideoPosting` | At once |
| One video, with its links | Report it, then take it down in the queue | At once |
| Every link that is out | [A new playback key](#recovery-and-rollback) | One run of the deploy workflow |
| Uploads that are halfway | [A new service token](#recovery-and-rollback) | The same |

Turning a switch off deletes nothing.

**When PostHog is down and videos should stay up**, a flag that was at 100% can go in `FEATURE_FLAG_OVERRIDES` by its
name alone, such as `climb-video-watching`. Take it out afterwards. **Never do that for a flag that is on for testers or
for a percentage.** The override opens it for every account, and watching for people who are signed out too. Leave that
one off until PostHog answers.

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
| Usage Data: Product Interaction | No change | | We don't keep who watched which video |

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

- Shared is "No" because Cloudflare works for us as a service provider, and other climbers see a video because
  its climber posts it. Google leaves both out of "shared".
- Encrypted in transit: Yes. A way to ask for deletion: Yes, in the app per video, by email, and with the account.
- The second purpose is there because admins watch videos that are reported.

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
| Google: a way to report a person | **No, only their videos.** Google wants to see "in-app functionality to report users and content, and to block users". #9121 adds it |
| A way to block somebody | In the backend since #9075, in the app with #9077. Don't open posting to everybody before that is in the stores |
| Contact details | Yes, `legal@boardsesh.com` |
| Apple: a filter for what gets posted | **No.** Nothing looks at a video before it is up. We have the rules, reports that hide a video at once, and a stop for a climber. Apple can ask for more |

The owner decides about the two that are missing before step 6 of
[Opening videos on a climb](#opening-videos-on-a-climb).

**Review notes, both stores.** Rules: `https://www.boardsesh.com/video-rules`. Contact for reports:
`legal@boardsesh.com`, on that page and on `/legal`. A reviewer needs an account that both switches are on for.

### Phone checks

1. With the flag off, open Add beta video and check the existing link flow.
2. Enable one tester. Open Your private videos and upload a portrait clip larger than 8 MiB.
   Pause and resume it. Scroll past the playing clip to check that playback stops.
3. Play the processed clip on iOS and Android. Check rotation, sound, seeking and retry.
4. Switch accounts and verify that the clip disappears. Check a revoked wall too.
5. Return to the owner, delete the clip and verify that playback files disappear from R2.

## Recovery and rollback

Which switch stops what is in [How to go back](#how-to-go-back). `HOSTED_BETA_ENABLED` is the one that denies
all new uploads, fresh upload links and playback grants in one go, of the pilot too.
Disable the mobile flag to hide the pilot's controls. Links to watch that are out still work: up to two
hours for a video on a climb, five minutes for a pilot clip. Keep the Worker, both secrets and the
backend cleanup job running so queued work can finish, account erasure still works and a video that is
taken down stays down. Deleting, reporting and the admins' queue don't ask for the rollout switches.

**The switch does not stop an upload whose links are out.** The Worker completes and encodes it
without asking the backend, until a day after it began. The same goes when `climb-video-posting`
is turned off, for them or for everybody, and for a climber who is stopped by an admin or loses access to the climb
halfway. To stop those too:

- For one video, delete it.
- For all of them, change `HOSTED_BETA_SERVICE_TOKEN` on the Worker and on the backend. Every link to
  send a part ends at once, and so do those of the encoder, which tries again. Until both have the
  new token, posting answers `CLIMB_VIDEO_BUSY` and removals wait. Links to watch go on.

**To end every link to watch at once**, change `HOSTED_BETA_PLAYBACK_KEY` in GitHub `Production`, run
**Deploy private beta videos**, then change it on Railway. The links end when the Worker has the new
key. Nobody can watch until the backend has it too. Uploads and removals go on. Do the same when the
key may have leaked. For one video, delete it.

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
  [instance](https://developers.cloudflare.com/containers/platform/limits/) is `standard-3`
  with 2 vCPUs and 8 GiB. Each attempt has a ten-minute request timeout. Inside it the
  encoder allows 90 seconds for the download and seven minutes for encoding. A slow transfer
  is retried. In CI, on two CPUs, a minute of 4K 30 fps HDR encoded in 107 seconds and
  36 seconds at 60 fps in 112. That gives no guarantee of live throughput or monthly spend.

## Local verification

```sh
vp run typecheck:video-worker
vp test run --project scripts scripts/__tests__/hosted-beta-worker scripts/cloudflare-apply.test.ts scripts/hosted-beta-deploy.test.ts scripts/dev-video.test.ts --reporter=agent
vp test run --project backend hosted-beta.test.ts climb-video --reporter=agent
vp exec python3 -B -m unittest discover -s infra/video/encoder -v
```

On the native release branch, also run `vp test run --project mobile hosted-beta --reporter=agent`.

`climb-video-viewers.test.ts` holds the table of who may watch, for every kind of viewer.
`climb-video-switches.test.ts` turns every switch on and off, with PostHog down too, and asks each way to a video.
`climb-video-rules.test.ts` and `climb-video-counts.test.ts` are about the rules and the five counts. The tests of
reports, the queue and take-downs are listed in [video-moderation.md](../product/video-moderation.md#where-it-is).
`hosted-beta-worker-play.test.ts` signs links with the backend's own code and opens them with the
Worker's. The Worker tests simulate bindings and container transfers. The Python tests exercise
FFmpeg and ffprobe. The [encoder CI job](../../.github/workflows/hosted-beta-video.yml)
runs those tests in the deployed image using synthetic footage with networking disabled.
The image has FFmpeg 7.1, which fails on some filter orders a newer local FFmpeg accepts, and
Homebrew's FFmpeg skips the HDR test. Trust the CI job over a local pass.
