# Compare tries

Two videos of one climb, played side by side (**Split**) or one over the other (**Ghost**), and
lined up on the same moves (#9043). They are two tries of your own, or your try and somebody else's video: a
reel, one they posted here, or a file they sent you. The faster climber waits at each lined-up move.

**Nothing leaves the phone unless they tap Share.** The video of a comparison is made on the phone. No request
to our servers carries a video, a file name or a moment. Any comparison can be shared, whoever
is in it. See [Sharing](#sharing).

## Where the code lives

| Piece | File |
| --- | --- |
| The clock for two videos, the ghost's place, lined-up moves. Pure | `packages/shared/video-compare` |
| What is saved, and finding an earlier pair again | `packages/mobile/src/lib/video-compare/` |
| Screen: load, menu, picking other videos | `CompareScreen.tsx`, `SavedCompare.tsx`, `CompareView.tsx` in `packages/mobile/src/components/video-compare/` |
| Both videos at once | `CompareTogether.tsx`, `use-synced-players.ts`, `compare-deck.ts` |
| One climber at a time | `CompareAlone.tsx`, `use-one-player.ts` |
| Sharing | `CompareShareButton.tsx`, `use-share-comparison.ts`, `make-shared-video.ts`, `export-plan.ts`, `SharingPage.tsx`, `ShareArt.tsx`, `exportSegments` and `watermarkStays` in `packages/shared/video-compare` |
| The Line up step | `use-line-up.ts`, `use-line-up-course.ts`, `LineUpStrips.tsx`, `ZoomStrip.tsx`, `use-strip-pan.ts`, `use-tile-stills.ts`, `use-match-preview.ts`, `LineUpScrubber.tsx`, `LineUpActions.tsx` |
| The Logbook row and picking two tries | `CompareOffer.tsx`, `use-compare-tries.ts` |
| "Compare with this reel" | `ReelCard.tsx`, `CompareReelHost.tsx`, `CompareReelSheet.tsx`, `use-reel-pair.ts` |
| Compare in the video player | `use-compare-hosted.ts`, `find-saved.ts`, and `use-compare-video.ts` in `packages/mobile/src/components/video-player/` |
| Saving a picked pair, for all of those | `keep-pair.ts` in `packages/mobile/src/lib/video-compare/` |
| Another climber's video from the phone's photos | `pick-beside.ts`, `use-pick-theirs.ts` |
| Settings › Videos | `packages/mobile/src/components/settings/videos/` |
| Events | `packages/shared/analytics/src/video-events.ts` |

## Getting in

- **The Logbook card's last row**, "Compare tries". It shows for 7 days after a log on that climb
  (`OFFERED_FOR_DAYS`), and for as long as a pair for that climb has its videos on the phone. It
  stays in view while the card is folded (`CollapsibleSection`'s `footer`). Climbers turn it off in
  Settings › Videos (`logbookCompareOfferShown`). Pairs with a reel don't count here: they would take
  the place of picking two tries. Climbers who can post a video get **Add video** in the same row for
  the same 7 days ([Beta videos posted to Boardsesh](../operations/hosted-beta.md)). The setting covers both, and is
  named after the buttons this climber has. After a send, Add video is the main button of the two. After
  a try, Compare tries is.
- **⋯ on an Instagram card in a climb's Beta Videos**, "Compare with this reel". It opens the pair
  with that reel when its videos are still on the phone, and the sheet below when not. Under it is
  [Report this link](beta-link-reports.md#sending-one), which TikTok cards have too.
- **Compare in the player** of a video that was posted here, on its right.
- **Your videos**: Select, two of them, Compare. The same two find their pair again.
- **The route** `/compare?id=…`, a full-screen cover. `lineUp=1` opens on the Line up step when the
  pair has no lined-up move yet.

There is no list of saved pairs. The newest pair of your own opens from the climb's Logbook row, a pair with a
reel or a posted video opens from there, and picking the same two videos finds any other pair. Once the posted video
is deleted, its pair can't be opened any more, only removed with **Delete all**. **Settings › Videos ›
Storage** has the size of all their copies together and **Delete all**. A climber who can post videos but has no
Compare tries gets Settings › Videos too, with the switch for the Logbook row (`useVideosPage()`).

Compare tries in the row and the ⋯ need a signed-in climber and a build
with the `ExpoVideo` native module: `useCompareTriesOn()`. An older build gets this code over the air too, without
the module. The web never shows them.

## Picking

`use-compare-tries.ts` opens the phone's own picker for two videos and needs no photo permission. Both are
copied, also where [Import videos](attempt-archive.md#links-instead-of-copies) links: a pair is kept only while it is among the newest.
iOS hands the file over as it was filmed; the default makes a compatible copy first, which takes
about as long as the video. With only one picked, we ask for the second.

What goes wrong is said in a dialog, not a toast. On iOS the player and Compare are covers, and
toasts draw behind them. Files that end up unused are deleted straight away, whatever failed.

The climb can change while the picker is open, because someone in the crew puts up another one. The
pair is saved either way, and we ask before opening it over the new climb.

`CompareView` stays mounted while "Pick other videos" is open and only lets go of the players. A
climber who comes back without picking any is where they were.

Two tries of your own open in Ghost, because they were most likely filmed from about the same spot.
A reel opens in Split.

Of two tries, the one filmed first is "Try 1" (side `a`), whatever was picked first. `keepPair` takes the
time from the library for its videos and from the file for a picked one. When either doesn't say, the
picked order stays. A pair saved before this keeps its sides, so its lined-up moves still fit.

Picking the same two videos again finds their lined-up moves. `comparisonFor` matches on climb, board,
and each video's length, dimensions and size in bytes. Two tries match in either order. A reel matches
only on its own side, and only a pair with that same reel: plenty of reels are exactly 15 or 30 seconds
long. When the phone doesn't say how large a file is, it starts a new comparison.

## Comparing with a reel

A sheet with three steps: save the reel in Instagram (Share, then Download), pick it, pick your try.
The two videos are picked one at a time, so we know whose is whose and can put the poster's name on
theirs. The comparison remembers the reel's link (`other.reel`) and the poster's
name (`other.name`), and nothing else about either.

**Instagram does the download. We never do**, not on the phone and not on a server. App Review
guideline 5.2.3 bars apps that save media from another service without its permission. Instagram has
Download on many public reels, but not all: the poster can turn it off, and it is only in the Instagram
app, not on its website. We can't tell which it is, so the sheet names both and blames nobody.

Only Instagram reels can be compared. TikTok has a save button of its own, so it could follow.

- `CompareReelHost` holds the sheet, so it is still there when the climber comes back from Instagram.
  It wraps the whole player: the shelf goes away while another climb settles, and the crew can put one
  up meanwhile. Where the player is a pane (an Android tablet, an unfolded iPhone Duo), turning or
  folding the device takes the player away too, so that one wraps the tabs (`app/(tabs)/_layout.tsx`).
- `/compare` opens once the sheet is fully gone. iOS drops a screen opened over a closing sheet.
- "Pick other videos" on a comparison with a reel comes back to this sheet.
- Compare is dark whatever the phone is set to, so its sheet has to be told. iOS paints a sheet's
  background itself, and `ModalSheet` asks for a dark one inside `AlwaysDark` (`sheet-modifiers.ios.ts`).
- An open sheet keeps the player route busy (`useReportRoutePlayerBusy`). Otherwise unfolding an iPhone
  Duo would close the player, the sheet and the videos picked so far.

## Comparing with a video posted here

One tap: the phone's picker opens for your own try while the other video downloads as an MP4. Going back from
the picker stops the download. What goes wrong with it is asked about once the picker is gone, because no
dialog opens over it. After a failed download the picked try is kept for the next go.

- The comparison remembers the video's id (`other.video`) and its climber's name (`other.name`). Compare on
  the same video opens that pair again, as they left it.
- A video of your own goes next to another try of yours. That pair opens in Ghost, like two picked tries.
- The download goes into the same folder as the other videos here and follows the same rules. If its climber
  deletes the video, the copy in your pair stays on your phone until the pair goes.
- Compare is not offered until the video is live, and only when the server knows its length and size.

## From Your videos

With [a local archive](attempt-archive.md) available and Compare tries enabled, select two attempts on one climb
to compare them, or select one and tap **Compare with beta**. Choose a climber’s posted video from
the cards. Only their MP4 downloads. The seven-day offer has no bearing on this entry point.

**Pick their video from your photos** is under the cards, and there without any: nobody has posted beta, there is no
signal, or this climber can't watch posted videos. It opens the phone's picker for one video, and the pair opens in Split
as **You** and **Other climber**. The file doesn't say who climbs in it, so `other` has no name, reel or video id.
Picking the same file again finds the lined-up moves. **Pick other videos** on such a pair keeps the climber's own side
and asks for the other one, and so does the page once the phone has cleared the copy.

**Compare** in the ⋯ of [a private attempt in the player](video-swiping.md#private-attempts) does the same for the
video in front. `CompareWithSheet.tsx` has their other videos of that climb, the beta cards and the row for the phone's photos, and both ways in use
`use-compare-selected.tsx`.

A borrowed side stores the account-scoped attempt ID and trim start with the length of that cut.
Playback resolves the ID with the current archive and downloads a cloud-only file on demand.
The clock and Line up count from the start of the cut. An earlier alignment still opens on its
original trim after an edit. Selecting the new cut starts another comparison. Playback speed,
layout, flips, crops and lined-up moves survive reopening. If a hosted download has left the cache,
select that beta in Your videos again to restore it.

A side that stays in the climber's own photos also stores the version of that video. `BorrowedCompare` opens
both one after the other, from iCloud when it has to, and holds them until the screen closes. After an edit in
their photos the same second is another moment, so `followEdits` (`borrowed.ts`) takes the new trim and length,
centres the crop and starts the moves again. The size says nothing about such a video, so finding an earlier
comparison goes by the version. A filmed video that went to their photos after it was compared gets its version then, and keeps its moves.

## Sharing

**iOS and Android, on builds with the native half.** The button is there only when the native module has
`composePair` (`isPairExportAvailable()`): iOS builds from 3.0 on, and Android 3.0 builds from 27 December 2026 on. What that has to do is in [Exporting a comparison: the native half](compare-export-native.md).

The share button is in the top bar, left of ⋯: **Save to Photos**, **Share to Reels** (with Instagram on the phone)
and **More…**, the phone's own share sheet. It is not in the Line up step, nor where one climber plays at a time.

- **Whoever is in it, it can be shared**: another climber's reel, a video they posted here, or a file of theirs.
  Until 28 December 2026 only two tries of your own could be. Climbers would screen record the others anyway, which
  comes to the same and looks worse. We don't ask whether the other climber is fine with it. Since version 3 the
  [video rules](https://www.boardsesh.com/video-rules) say so to everyone who posts a video here.
- **Names.** Split has both names under the videos. With somebody else in it, the climber's own side has their profile
  name, because "You" would be whoever watches it. While the profile loads, or without signal, it is the name that
  the phone kept for the header (`readHeaderProfile`), and "Climber" when there is none. The other side has the
  name or @handle that the comparison kept, or "Other climber". Ghost has no names.
- **What you see is what you share**: Split or Ghost, crops, flips, the ghost's place and visibility, and the waits
  at the moves. It is the whole shared clock at normal speed, without sound. The loop and the speed stay out of it.
  Longer than 3 minutes is refused, and Reels takes 3 to 60 seconds and 45 MB from here.
- **1080 × 1920.** Split keeps the shape of the stage on an iPhone, with the climb above it and the names below.
  Ghost fills the frame in the shape of the other video. `export-plan.ts` works all of it out, so it can change
  over the air.
- **The mark** is the word Boardsesh with the climber's Instagram handle under it, when their profile has one. It
  is only on comparisons. A link to a post or a reel on their profile is not a handle (`markHandle`), and neither is
  the profile while it loads: a share before that has the word alone, and the next one is made again with the handle. It jumps between the corners of the stage every 4 seconds, and stays out of the middle
  third and the black bands. It is one picture in many timed layers.
- **The players let go of their videos** while it is made, because the phone needs its decoders. They come back
  where they were. Cancel, closing the page and signing out all stop it and leave no file.
- **The finished video is kept** in `compared-videos/` as `shared_<id>_<look>.mp4`, one for each comparison. `look`
  is a key of everything that shapes it (`lookOf`), so a second destination is instant and any change makes a new
  one. It goes when the comparison's copies go. Raise `VERSION` in `export-plan.ts` when the same comparison would
  come out differently.
- The stories under **Compare / Share** go through all of it with a phone that only acts as if it makes the video.

## What is saved, and where

- The record is in AsyncStorage under `boardsesh_comparison:<id>`: climb, layout, crops, flips,
  lined-up moves and, for somebody else's video, their name with the reel's link or the video's id. It carries its owner, and another account on the phone never sees it.
- **Only picker copies, downloaded beta and shared comparisons** are in `compared-videos/` in the app's cache. The 5 newest pairs keep theirs
  (`KEPT_WITH_VIDEOS`). Older pairs, and any the system clears, keep their moves and ask for the
  videos again.
- Signing out or deleting the account clears the comparison records and their cache, leaving library media alone, as the first step after the token is gone. That
  also goes for a sign-out where the server turns out to have ended the session already. A session that
  only expired removes nothing. Another account signing in removes what the one before left, and never its
  own pairs, also when the clean-up comes late. The videos in the upload queue follow the same rule, in the
  same place (`packages/mobile/src/lib/account-files.ts`). `VideoPostRuntime` asks for it at every sign-in
  and start.
- PostHog session recordings mask images but not videos, so the stage and the filmstrips sit in a
  `PostHogMaskView`. Any new view that shows a frame needs the same. The page that makes a shared video shows none.

## Playing two videos

`step()` in `@boardsesh/video-compare` holds the rules and returns commands. `CompareDeck` carries
them out on two expo-video players. Things that are easy to break:

- On iOS, setting the speed of a paused player starts it. Play first, then set the speed.
- After a seek, iOS reports the old position once before the new one.
- A new timeline stops both videos. Flipping one changes only the ghost's place, so the timeline is
  rebuilt only when a moment changes.
- A late report is twice as far past a move at 2×, so the slack around a move grows with the speed (`stretch`).
  Without that, a climber who waits would jump back there. How far apart the two may get between moves grows as
  well, to 0.6 s of video at 2×: with less, players that start slowly stop for each other over and over.
- The Line up step borrows the players (`standBy`). The deck ignores them until `resume`.
- An Android player holds what it has read ahead in the app's Java memory: up to 138 MiB each when nobody says
  otherwise, where many phones give the whole app 192. `limitReadAhead` (`lib/video-read-ahead.ts`) gives a video
  on the phone 40 MiB and leaves a stream alone. `preparePlayer` calls it. A player made any other way has to call it too.

## Lining up

The step stays open until the climber is done, so a whole climb takes one visit. **The scrubber moves both
videos, a strip moves only its own.** Lined-up moves have the same number on both strips and the scrubber,
and a tap on a number goes there.

- **A strip shows about five seconds, sliding under a fixed line** (`ZoomStrip`): 60 points a second, two for a
  frame of most videos. A drag goes on from where the strip is, so a touch never moves the video by itself. It
  comes to rest in the middle of the frame on screen, where a rounding error can't show the one before. The
  arrows step by the length of a frame in that file, or 1/30 s when it doesn't say.
- **Anything else that decides where a video is ends a drag or a coast** (`onStrip`, `stopStrips`), and at once
  rather than with the next drawing. A strip that still coasts would otherwise seek away from the number that was
  just tapped, or from the spot that was just lined up.
- **While a finger is down, the players are in scrubbing mode** (`useLineUpHolds`), and no stills are read: both
  want the same decoder. On Android a player in that mode can't play, so leaving the step turns it off first. On iOS a player in
  that mode skips a seek to where the last drag took it, so the last seek of a drag comes after letting go.
- **Stills arrive nearest the line first** and are kept as long as the player is. Every one makes a new `Map`,
  because the React Compiler draws nothing for one that changed in place.
- **The arrows stay beside the strip.** In a row of their own the strip would be 88 points wider, but the videos
  would lose the height of that row.
- **Play next to the scrubber checks the match** (`useMatchPreview`): from a second before it to a second after,
  over and over at half speed, then back to the same frames. The button at the other end changes the speed, from
  ¼ to 2×, and a faster loop goes through more of the climb (four seconds either way at 2×). It is a speed of
  its own: the one outside the step stays as it was. It has a clock of its own with one leg
  (`buildAround`), because on the real one the faster climber stops at every move. The deck lends the players to
  a second deck for it, so its place, speed and loop are still there afterwards. Anything that moves a video,
  lines up or leaves the step ends it, and so does the phone stopping a video. The strips and the scrubber stand
  still meanwhile, because "Line up here" still saves the match. The button shows stop, not pause: it doesn't
  hold the frame it was tapped on.
- **The icon next to Done switches between Split and Ghost.** It isn't the control of the page outside, because
  that would take its height from the videos. Nothing else changes with it: an unsaved match and a ghost that
  was already placed stay.
- **The button says what it does:** Line up here, Change move 3, Replace move 3, or Lined up when there is
  nothing to do. Remove is always next to it, so neither moves under a thumb. It is a `BottomActionBar`
  because lining up is a quick repeated commit. Close and Done are in the top bar.
- **Dragging both strips on is the next move.** One video half a second or more away and the other along with
  it, in the same direction (`hasLeft`), starts a new move. Less, or only one video, corrects the move it was on.
- **The newest match wins.** Climbers don't go backwards, so a move that is later in one video and earlier in
  the other, or within `CLOSEST_MOVES` of another, can't stand next to it. `settleMove` takes the old one out.
  We say so before the tap (never while a finger is dragging) and Undo brings it back. Refusing the new one
  was a dead end: the older one is just as likely to be wrong.
- **Each move is saved as it is lined up.** Done also keeps the last new match made by hand, on screen or
  scrubbed away from to check it, then plays on from where the videos are. Lining up, removing, undoing or a
  tap on a number drops a match that was scrubbed away from, so it can't come back uninvited. Close and Android's Back leave
  only that out. Undo goes back one tap, and Done after it leaves out what was undone. A change to a move
  that was already lined up counts only while it is on screen.
- **A new spot is a guess** (`guessAt`): between two moves both climbers are the same share of the way there.
  The clock that plays has the faster one wait at the move instead, and starting from that put the new move
  on top of the old one.
- **A match by hand counts for the scrubber right away** (`useLineUpCourse`), so scrubbing on without lining up
  keeps the two together.
- Don't lower `CLOSEST_MOVES`: older app versions drop moves that are closer when they read a pair.

A phone that can't decode two videos falls back to one climber at a time, on the same clock.
Switching climbers stays on the same move.

## Ghost

Each lined-up move keeps where the faded video goes (`GhostPlacement`): shares of the frame, a size
and a turn. Between two moves it glides. If a camera moved between them, the page says the ghost can
drift. That is a limit of placing by hand.

## Events

`Compare Opened` (surface, source, against a try or a climber, layout, number of moves),
`Compare Move Lined Up` and `Compare Pick Failed`.
Closed values and small counts only: no climb, climber, reel, file or length.

Surface `share` is a video that another app shared, from somebody who can't post it.

Surface `reel` covers both the "Compare with this reel" sheet and Compare in the video player.
A comparison that is shared counts as `Video Shared Out` ([Private attempts](attempt-archive.md#counted-steps)).

## Not proven yet

Two 4K HDR videos on a cheap Android phone. If that fails without an error from the player, the
fallback will not start by itself.
