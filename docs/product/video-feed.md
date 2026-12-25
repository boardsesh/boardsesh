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
- **A video that is gone**, taken down or not theirs to see any more keeps its page, says so, and is swiped past.
- **Links never take a swipe.** They are cards on the last page and open in Instagram or TikTok.
- **The last page only shows what is real.** No links, no heading. Nobody who can post, no **Add video**. While more
  is on its way there is a spinner and not "That's every video". When it did not load, it says that.
- **With one video** the first swipe is the last page.

## Which video plays

- The page that fills more than half of the screen is the one in front. It plays, and the others stand still.
- **Two players at most**: the page in front and the one before it. `mayPlay` in `VideoPager.tsx` decides, and the
  place to change it is there. A page makes its player one step after the old one is gone, so there are never three.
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

- **Who gets the finger.** The first 10 points decide. Up or down first is a swipe, and the tap, the hold and the
  sideways drag are over. A finger that stays within that for 0.3 s holds, and may then roll 60 points in any
  direction without turning the page. Sideways first is a drag, until the finger is up.
- **How.** `PagerList.tsx` has a pan of its own next to the list's scroll. It moves nothing and only takes the touch
  away from the page. Without it a slow swipe on Android could become a hold halfway and stop between two pages.
- Pulling down only closes when the finger went down with the first page at rest. ✕ and Android's Back always close.
  There is no iOS back swipe on this screen.
- **No swipe and no tap on a video lights a wall.** Only **Put on board** on the climb's sheet does.
- The pages don't move while one is busy: getting a file, sharing to Instagram, deleting.

## Without seeing it, or without motion

- The video has two named actions, **Next video** and **Previous video**. The last page has the second one.
- After a turn a screen reader hears "Video 2 of 5", whose it is and which climb. The number is left at "Video 2"
  while more may come. It only finds the page in front.
- The actions cut to the page. Nothing slides that a finger does not move, so Reduce Motion changes nothing here.
- Every frame and cover is in a `PostHogMaskView`.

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

Stories: `video-pager--*` in the story index of a development build.
