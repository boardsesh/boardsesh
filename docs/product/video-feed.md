# Swiping between beta videos

A video posted on Boardsesh opens on a page of its own (`/video`, #9143). Swipe up for the next one (#9144,
part of #9083). What one page looks like and how one video plays is in
[hosted-beta.md](../operations/hosted-beta.md#watching-a-video). This is about several of them.

Only climbers who can watch hosted videos (`useClimbVideoAccess()`) get here.

## What the next swipe shows

The list they came from, in the order of its cards. Never another climb, and never a suggestion.

| Opened from | Swipe up | Last page |
| --- | --- | --- |
| A climb, card or **See why** | The climb's other hosted videos | "That's every video on Left Hand First", **Add video**, the Instagram and TikTok links |
| A profile, shelf or See all | The climber's other hosted videos | "That's all of Morgan's videos" |
| A notice about their own video | That climb's videos | As for a climb, without **Add video**: a notice doesn't say which board |
| The admin's list of reports | Nothing | None |

- **`openVideo({ video, list })`** takes the list and says where it is from. The player starts where `video` is in
  it. One that is not in there goes first.
- **The list goes on by itself.** A climb's comes in one piece, 50 at most. A climber's comes a page at a time, with
  the page size of the shelf or the grid, so both share one answer. The next page is asked for with two videos to
  go: one request per end.
- **Nothing moves under the finger.** What they were given keeps its place (`grow-list.ts`). A video that is new at
  the end is added. One posted meanwhile goes on top, so it waits for the next visit.
- **A video that is gone**, taken down, reported by them or from a climber they blocked keeps its page, says so, and
  is swiped past.
- **One of their own that goes up again** has another id. The pager remembers that one for the page (`SeenVideo`), or
  Remove would be about the old one. The same goes for a board they changed.
- **Links never take a swipe.** They are cards on the last page and open in Instagram or TikTok.
- **The last page only shows what is real.** No links, no heading. Nobody who can post, no **Add video**. While more
  is on its way there is a spinner and not "That's every video". When it did not load, it says that.
- **With one video** the first swipe is the last page.

## Which video plays

- The page that fills more than half of the screen is the one in front. It plays, and the others stand still.
- **Two players at most**: the page in front and the one before it. `mayPlay` in `VideoPager.tsx` decides, and the
  place to change it is there. A page lets go of its player for new links and in the background, and `VideoPage.tsx`
  only makes the next one a step later, on the page in front. So there are never three, not even for a moment.
- The cover shows until the first frame.
- Links are asked for when a page gets its player, not before. `askForLinks` in `VideoPager.tsx` is the one place
  that says where they come from.
- **A new video starts at 1×.** Back on one they have seen, it goes on from the same second, at the same speed, and
  stays paused if it was. The places are kept until the player closes.
- **The sound** starts off and stays as they set it. Only the video in front is heard.

## Fingers

| Finger | Does |
| --- | --- |
| Up or down | The next or the previous video. Also from the line in the bar |
| Down on the first video | Closes, past 120 points or with a flick |
| Tap, hold, sideways | As on one video |
| Two quick taps | [Likes it](#likes) |

- **Who gets the finger.** The first 10 points decide. Up or down first is a swipe, and the tap, the hold and the
  sideways drag are over. A finger that stays within that for 0.3 s holds, and may then roll 60 points in any
  direction without turning the page. Sideways first is a drag, until the finger is up.
- **How.** `PagerList.tsx` has a pan of its own next to the list's scroll. It moves nothing and only takes the touch
  away from the page. Without it a slow swipe on Android could become a hold halfway and stop between two pages.
- The line in the bar has the same rule: 10 points sideways to drag it, 10 up or down and it is a swipe. The one in
  Compare still takes 4.
- On the half of a page that is on its way out or in, the bar and the line do nothing, and neither do the names
  (the climb, the gym, Follow) and the rail.
- Pulling down only closes when the first page was at rest and is again, and the finger ended up lower. Up and flung
  back down is a changed mind. ✕ and Android's Back always close.
  There is no iOS back swipe on this screen.
- **No swipe and no tap on a video lights a wall.** Only **Put on board** on the climb's sheet does.
- The pages don't move while one is busy: getting a file, sharing to Instagram, deleting.

## Likes

A heart is the first button on the rail, above **Compare**. Under it is the number, short ("1.2k"), or **Like**
while there is none. Red and filled is liked. Two quick taps on the video like it too. Those never take a like back:
that is the heart's job. Who may like what, and what the server does with it, is in
[hosted-beta.md](../operations/hosted-beta.md#likes-on-a-video).

- **A pause waits for nothing.** The first tap pauses at once, like any other. When a second one ends within 350 ms of
  it, the video goes back to how it was, playing or paused, and a heart comes up where the finger was. So the price
  is on the like: the picture stands still between the two taps, for 0.1 to 0.3 s. A double tap recogniser would put
  it on every pause: about 0.3 s until the phone knows that no second tap is coming.
- **A finger that holds, drags or swipes is never half of a double tap.** There is no gesture for one. The tap itself
  looks at the time since the last tap (`use-page-gestures.ts`), so nothing changed in who gets the finger.
- Quick taps after the second give another heart each, and no pause.
- It works in slow motion too, when the rail is away.
- **No heart** on one of their own that is going up, being prepared, hidden or taken down, nor for an admin with a
  report to decide. Two taps are two taps there. Their own live video takes their like.
- **It shows at once** and goes back when it did not save, which they are told while that video is still in front.
  Without a signal they are told right away, and nothing shows that is not so.
- **One request at a time.** What they tap meanwhile only changes what they want in the end, and that is sent when
  the first has its answer, if it still is something else. Like, unlike, like is one request. One that failed can have
  arrived with only its answer lost, so then the last wish is always sent, and the lists are asked for again.
- **The same everywhere.** The climb's list, the climber's and the pages of the player each have a copy of the video.
  `videoLikes` knows what was liked on this phone since the app started, and `useVideoLike` looks there first. A list
  that lands is heard only when it was asked for after the last answer about that video, so a refetch that was
  already on its way can't undo a like. The next account starts with nothing.
- A screen reader hears "Like, 12 likes" or "Remove like, 13 likes", with the whole number. The button is its double
  tap. With Reduce Motion the heart fades in and out and does not grow.
- **The notice** "Sam liked your video on Left Hand First" opens the video, or its climb when it can't be watched.

## What they watched

The app remembers which videos a climber watched, so the feed can show them others (#9148). What the server keeps, and
for how long, is in [hosted-beta.md](../operations/hosted-beta.md#what-a-climber-watched).

- **A look** starts when the video in front really plays, not when its page comes up. It ends when they swipe on, close
  the player or leave the app. Coming back starts another one. A glance at the notifications ends nothing.
- **`watchedAt` is when the look ended**, by the phone's clock, and never changes. `sentAt` is that clock again, taken
  for every try.
- **Not counted:** their own videos, one an admin opens from a report, one that is not there for everybody, and anybody
  who is signed out.
- **How they watched** goes along only under an Allow of their own to a text that named it: how far, how long, replays,
  slower than 1×, **Open climb** and **Put on board**. Without one that never gets into the phone's list, so it isn't
  sent either. The "on" outside the regions where we ask is not an Allow.
- **Which text that was**, only the account knows. The app asks `videoWatchDetail` when it starts, after every change of
  their answer, and again on coming back or finding a signal when there was no reply. The reply counts for that account,
  sign-in and Allow only. No reply counts as no, also from a server that is too old to say. An Allow given on this phone
  to the new text counts at once (`watch-detail.ts`).
- **The whole look, or nothing.** Not allowed at any moment of a look means none of it for that look, also when they
  allow it again. Coming back from a glance the app asks for their answer again and doesn't know it for a moment. That
  is no "No", but a look that ends right then loses how they watched. A "No" strips it from the looks that still wait.
- **It costs no render.** `WatchLook` is a plain object that adds up what the player already reports 20 times a second.
  How far and how long come from the video's own clock, so the phone's can jump.
- **Waiting for a signal.** Looks wait on the phone, 100 at most, for one account. They go 10 seconds after a look, 50
  at a time, and also when the app goes to the background, comes back or finds a signal. A look leaves the phone's list
  once the server has it. Signing out, Clear and the switch empty the list and stop a request that is on its way.
- **A failed send is silent.** No message, and never an error report: the error of a request carries all that was sent.
  `reportError` drops it by the name of the mutation. A failed switch or Clear does get a message, and no report either.

**Settings › Videos** has **Remember what I watched** and **Clear what I watched**, for whoever can watch. Off clears
too, and the question before it says so. The line under them says what is kept for this account now: which videos and
when, or also how. When it is not how, it says that and leaves it there.

## Without seeing it, or without motion

- The video has two named actions, **Next video** and **Previous video**. On the last video the first one is **Last
  page**, and the last page has only the second one.
- After a turn a screen reader hears "Video 2 of 5", whose it is and which climb. The number is left at "Video 2"
  while more may come. It only finds the page in front.
- The actions cut to the page. Nothing slides that a finger does not move, so Reduce Motion changes nothing here.
- Every frame and cover of a video posted here is in a `PostHogMaskView`. The thumbnails of Instagram and TikTok links
  on the last page are not: those are public over there.

## Where it is

In `packages/mobile/src/components/video-player/`:

| Piece | File |
| --- | --- |
| The list a video is opened with | `open-video.ts` |
| Which list it is, and one page of it after another | `VideoScreen.tsx`, `use-video-list.ts` |
| The page in front, players, sound, places | `VideoPager.tsx` |
| The list itself, and who gets the finger | `PagerList.tsx` |
| One video and all that can be done with it | `PagedVideo.tsx` |
| The last page | `EndPage.tsx`, `EndPageView.tsx` |
| The heart, the double tap, the heart that comes up | `use-like-video.ts`, `like-button.ts`, `LikeBurst.tsx` |
| Which likes this phone knows | `lib/climb-videos/video-likes.ts`, `use-video-like.ts` |
| One look | `use-watch-look.ts`, `lib/video-watches/watch-look.ts` |
| Looks that still have to be sent | `VideoWatchRuntime.tsx`, `lib/video-watches/watch-queue.ts` |
| The switch and Clear | `components/settings/videos/use-watching.ts`, `watching-section.ts` |

`lib/` and `components/settings/` are in `packages/mobile/src/`.

Stories: `video-pager--*`, `videos-settings--*`, and `video-screen--liked`, `--not-liked-with-count`, `--big-count` and
`--like-burst`, in the story index of a development build.
