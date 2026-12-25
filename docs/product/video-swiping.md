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
- The pages don't move while one is busy: getting a file, sharing to Instagram, deleting, or with its comments open.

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

## Comments

Under the heart, when `climb-video-comments` is on for them. They open over the lower half, and the video goes on
above them. All of it is in [video-comments.md](video-comments.md#in-the-app).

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
| The comments | `components/video-comments/`, which `PagedVideo.tsx` has through `use-video-comments.tsx` |

Stories: `video-pager--*`, and `video-screen--liked`, `--not-liked-with-count`, `--big-count` and
`--like-burst`, in the story index of a development build.
