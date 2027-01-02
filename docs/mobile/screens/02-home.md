# Mobile Home

The web landing page (`/`) is marketing only since W-16 (#4435). This page covers the app's Home tab, top to bottom.

**The rule Home is built on:** you are on a board; tap Climb. The bar says which board, and one button takes the climber to it. Starting a session is an extra under that, never a step before climbing.

**One source for the board.** Every board-bound part (the pill in the bar, Climb and Session, Fresh beta, This week on your board, At {gym}) reads `useHomeBoard()`, so a board switch moves them together. It is the climber's stored board. With none stored it is worked out from their own boards: the only one, else the busiest of the type they log most.

### Home tab

**Mobile route:** `packages/mobile/app/(tabs)/home/index.tsx`, which renders `packages/mobile/src/screens/home/home-screen.tsx`. Its hooks sit beside it, one for each job: layout, beta board, feed, feed cards, refresh and header.

**Layout:** A `FlashList` whose rows are the feed. Everything above the feed is the list header: at most one notice (see below), the sections the climber switched on, in their order, then a centred **Customize Home** text button, then the feed heading, always "From your crew". The top chrome floats over the list as on the other tabs: account avatar leading, the board you're on beside it (see [the board pill](#the-board-pill)), notifications and find climbers trailing, and no title or scope menu on any platform (#9611). The iOS route keeps its `title` for the back button's long-press menu and draws it clear.

**Signed out:** a "Sign in to see your feed" placard takes the whole screen: no bar, sections or feed. The board pill sits under Sign in there, so somebody signed out can still find and change their board. Native redirects to login before Home renders, so this is mostly the browser app.

**How it looks.** Large art leads and the shapes alternate, so sections don't read as one long list. Climbs and playlists are horizontal shelves of cards: `HomeClimbCards` draws every shelf of climbs from `ClimbArtCard` (`large`, 148 wide, for climbs new to them; `compact`, 104, for ones they saved), and playlists use Discover's cover card. Back to your projects is the only list above the feed, compact because the climber knows those climbs and looks for the grade and the tries. A section's title is a `ShelfHeader` with its action beside it, never a row under the content, and sections stand 28 pt apart (`SHELF_SECTION_GAP`), except the crew rings, which keep 20 pt under them. A climb card's art stands in one filled frame whatever the board's shape, so boards side by side start and end level. Beside its grade is an angle at most; anything longer ("set at 40°") is a line under it, where it wraps. The room for those lines comes from the climber's text size (`useClimbCardDetailHeight`), so the cards of a shelf are equally tall. Only a playlist shelf has its height before its cards are drawn; a shelf of climbs takes it from them.

**The first frame.** The native tab bar draws Home while it is hidden, and that is what a tap on Home shows first. Nothing may ask for data then, so `HomeSectionPlaces` draws boxes from what this phone kept of last time: the rings' circles, Climb and Session, and the quick tiles. The boxes of Climb and Session are as tall as the two were last time at this width and text size (`src/lib/home-climb-tiles-memory.ts`, on the phone only, dropped at sign-out), and a guess from the text size before there was one. So the tiles stay where their boxes were. What can still move them: a phone with no board, a session that started or ended since, and an import card. "N climbing here" is known only after a request; it goes on a tile that has room for it, and only makes the row taller at a large text size. Customize Home, the feed heading and the feed come in with the sections. The sections under the tiles have no box and take their place as each has something to show.

### Notices: one at a time

The **gym arrival card** comes before all of these, right under the bar and above the rings: "You're at Climbat La Foixarda", with Switch and ✕, when the app finds the climber at another gym than their board's ([gym arrival](../../product/gym-arrival.md)). It is not one of the notices (`HomeArrivalCard`, in `HomeHeaderView`'s `arrival` slot), so a scan that is still listening holds none of them back. While it shows they wait, except work in progress (`HomeRunningNow`).

`HomeNotices` draws at most one card above the sections (`lib/home-notices.ts`). The first that applies wins:

1. **Logbook import**, while a copy runs or a logbook has just landed (see [logbook import onboarding](../../product/logbook-import-onboarding.md)).
2. **Year recap**, from 1 December to 31 January, for a signed-in climber with `profile-summary` on whose year has 10 sends or more. It is the Profile's year card itself (`YearRecapPlayCard`): "Your 2026 on the wall", one short line of sends and climbing days ("174 sends · 52 days") with Play your year beside it, and a ✕ in the corner. About 88pt tall: the button shares the line's row (`CardActionRow`'s `leading`) and goes under it only when the two don't fit or from text size 1.3. Both copies run on one model (`useYearRecapCard`): one every-board year read shared with the Profile card and the player, and one closed-cards record, so closing it on Home closes it on the Profile and the other way round. A thin year shows nothing on Home; the Profile's card offers the logbook import instead. It reads nothing outside the window, with the flag off or unresolved, signed out, switched off, once closed, or before Home's first focus. Offline the read pauses and nothing draws. Taps send `Home Section Tapped` with `section: 'yearRecap'`, `target: 'play' | 'close'`.
3. **Support card**, days 1 to 7 of each month on US iPhones (`lib/support-asks.ts`).
4. **Store prompt**, in the browser app on a phone.

Each notice decides from its own inputs through a hook (`useHomeLogbookImportNotice`, `useHomeYearRecapNotice`, `useHomeSupportNotice`) and only the winner mounts. None of them records an impression, and the support card spends its month only on a close or a tap, so a card that loses costs nothing and comes back once the one above it goes. A notice whose first read is still in flight holds the ones under it, so a lower card never draws and then gets replaced. A paused (offline) or failed read stops holding. The store prompt is last and decides inside its own component.

In December and January the year recap beats the support card. A climber with a ready year sees the support card in the first week of the month only after closing the recap.

### Sections

The climber shows or hides each section and orders all but the feed, which stays last because it scrolls forever. The default order, top to bottom (#9611):

| Id | Name | What it shows | Default |
| --- | --- | --- | --- |
| `rings` | Your crew now | The crew rings: climbers you follow who are on a wall now or posted videos (`HomeCrewRingsSection`); see below | shown |
| `jumpBackIn` | Jump back in | Climb and Session, the first two tiles of its grid (`JumpBackInSection`); under it the Wi-Fi of the gym the climber is at (`HomeWifiRow`), then your import while a video import waits (`HomeImportHero`); see below. Quick tiles come last; see below. Pinned | always shown |
| `projectBeta` | New beta for your projects | Videos by others, not watched yet, of climbs they tried and have not sent (`HomeProjectBetaSection`); see below | shown |
| `beta` | Fresh beta | The newest community beta videos, a horizontal shelf (`HomeBetaSection`); see below | hidden, or shown where there is a [video feed](../../product/video-feed.md#in-the-app) |
| `week` | This week | Sessions, sends and weeks running (`HomeWeekSection`) | shown |
| `boardWeek` | This week on your board | Trending and New climbs on the board you're on, with why each is there (`HomeBoardWeekSection`); see below | shown |
| `gym` | At your gym (titled "At {gym}" on Home) | What goes on at the gym of the board you're on (`HomeGymSection`); see below | shown |
| `projects` | Your projects (titled "Back to your projects" on Home) | Climbs with logged attempts and no send (`HomeProjectsSection`) | shown |
| `climbLater` | Climb later | The three climbs saved last that the climber has not sent (`HomeClimbLaterSection`); see below | shown |
| `newBenchmarks` | New benchmarks | New benchmarks that fit the climber's boards, their grade first (`HomeNewBenchmarksSection`); see below | shown |
| `playlists` | At your level | Hidden gems, New and At your level (smart lists, with counts), then All playlists on Discover | shown |
| `session` | Session | The last workout this phone ran, or the running session's timer and Open session (`HomeSessionSection`). No Start button, as Jump back in has it; nothing is drawn without a workout or a session | hidden |
| `feed` | Feed | "From your crew"; locked last | shown |

**Pinned.** Jump back in can't be hidden, and only `rings` may sit above it, so the way back to climbing is always in the first two places. The spec says so with `pinned` and `mayPrecedePinned` (`src/lib/section-layout.ts`). In Customize Home its row has a name, "Always shown" in its description, arrows and no switch, and the arrow that would break the rule is greyed out.

**Not built.** `HOME_SECTIONS_NOT_BUILT` in `src/lib/home-sections.ts` holds sections that have a place and draw nothing, which Customize Home does not list. It is empty now. A section added ahead of its drawing goes there, so nobody is taken to have chosen a switch they never saw.

**Focused** shows Jump back in, New beta for your projects, This week and the feed, and hides the rest. It keeps the climber's order. **Show all** turns every section on. **Restore defaults** resets order and switches.

**Everything off (#9252).** A section a stored layout has never heard of starts on its default switch, unless the climber switched off everything that has a switch, the feed included. For them it starts off, so a release never fills a Home somebody emptied. This is Home's rule alone (`newSectionsStayOffWhenEmptied` in `HOME_SECTIONS`): Profile, Discover, the video buttons and the player start a new section on its default. For a climber coming from V1, V1's own switches decide. One who kept only Session, Your board or the feed kept something; where that leaves every V2 switch off, the record says `emptied: false`, until they use a switch in Customize Home. Fresh beta's server default follows it too, and `FreshBetaGate` asks nothing for such a Home. A section that was on by default and is the last one left on counts as the climber's choice and is stored.

### Crew rings

`HomeCrewRingsSection` (#9611): a row of photos without a title. The rule is `crewRings` in `components/home/crew-rings.ts`, and the row that only draws is `CrewRingsRow`.

- **Who:** the climbers you follow who are connected to a session right now, then those who posted a video in the last 14 days (`crewVideoRings`, see [the server's side](../../product/video-feed.md#crew-rings)). Live ones keep the order of their sessions; then come those with something new, then the watched ones, both by their newest video. Somebody who is both is there once, as live.
- **What a ring says:** amber with "Live" is on a wall now. Violet with a play badge has videos you haven't watched. Grey, with a quieter name, has only videos you watched. The colour never says it alone, and the spoken label has it in words with what a tap does.
- **A tap** on a live ring opens the join preview, or Record when this phone is in that session. On the others it opens the player with their unwatched videos, from the newest, or with all of them when none is new. A swipe goes on with that climber's videos.
- **After watching:** back on Home the phone sends what was watched at once (`useRingsAfterWatching`) and asks for the rings again when the server has it. With the watch history off the server calls everything unwatched, so the phone goes by its own mark: per climber the newest video they had when their ring was opened (`src/lib/crew-rings-memory.ts`, one account, on the phone only). Turning the history on or off, or clearing it, drops the marks. Every account boundary drops the whole record. A phone asks the server once per sign-in and start whether the history is off (`learnWatchHistoryOnce`), as a new install can't know.
- **Requests:** one for live sessions (every 60 seconds while Home is in front) and one for videos (old after 5 minutes). Neither while the section is hidden, Home is not in front, or for somebody who is signed out or follows nobody. Who may not watch videos gets the live rings alone. The number they follow is asked for first, unless there were rings last time.
- **Space:** still circles hold the place from the first frame, while the first answers are on their way, unless there was nobody last time or they follow nobody. Then nothing is drawn. The row sits above the Climb button, so it only appears with the first frame of a visit, or within 2.5 seconds after a pull (`useRingsRoom`). What is found later waits for the next visit, and `Live Sessions Shelf Viewed` counts it with `state: 'withheld'`. A row with nobody left closes up once no finger is on Home (`home-touch.ts`). A failed request draws no error row.
- A session listed only for a followed board or the selected board, with nobody you follow in it, has no ring. The Session tile counts it (see below), and the board's own sheet lists it under "Climbing here now".

### The board pill

`components/home/board-pill/` draws the board you're on in the top bar: a round picture of it, its name with a caret, then "{gym} · {angle}°", or the size when it has no gym ("7x10 · 40°"). The size comes from the app's own board catalogue, so it needs no signal. A tap opens [the board sheet](#the-board-sheet). `HomeBoardPillView` draws every state from props, `useHomeBoardPill` fills them, and the stories are `dev/stories/home-board-pill--*`. How it sits in each bar is in [mobile chrome](../../design/mobile-chrome.md#homes-board-pill).

- **The name** leaves out the gym, which is on the line under it, and a board called after its make is short: "Kilter Original" for "Kilter Board Original" (`home-board-summary.ts`). A Tension Board 2 keeps its 2 ("Tension 2 Mirror"), which tells it from the first one.
- **No room:** the gym shortens first, then the name, and the angle never. Under 112pt the pill is the picture and the caret. The screen reader label always has all of it.
- **Reading the board:** two grey lines and nothing to tap.
- **No board:** "Find your board", which opens the board picker and goes on to Climbs after the pick.
- **The stored board could not be read:** "Retry", with what went wrong under it. It never says Find your board, and never names a board Home worked out: Climb would save that one over the climber's pick.
- **After a pick:** in iOS 26's bar the pill keeps the last board until the sheet or the picker has slid away (`useSettledHeaderValue`), because a title that changes under a closing screen can freeze the bar (#6619). The tiles change at once.
- **Analytics:** `Home Board Pill Tapped { action: 'switch' | 'find' | 'retry', board_name }`.

The pill and the tiles under it read the board from one hook, `useHomeBoardState`, so they agree, except for the moment the pill waits for a closing screen.

### The board sheet

`components/home/board-switcher/` is the sheet under the pill: **Boards**, with ✕ leading, and search and + trailing. Both open the board picker (`/boards`, back to Home), once the sheet is gone and the bar has drawn the board it held (#6619). `HomeBoardSwitcherSheetView` draws every state from props, `useHomeBoardSwitcher` fills them, and the stories are `dev/stories/home-board-switcher--*`. The pill opens it through a small store (`home-board-switcher-store.ts`), as no context reaches UIKit's title view. Nothing is mounted or asked for before the first tap.

- **This gym's boards** come first, as covers under the gym's name, with the board you're on first. It has a ring, a check and the selected state. Only with two boards or more at the gym. The list is `useGymBoards`, which the drawer host already keeps warm.
- **Your other boards** are rows: the climber's own (`useMyBoards`, the first 20), without the ones above. With more than that, **See all your boards** ends the list and opens the picker. Without the gym's row it is one list, "Your boards", and the board you're on leads it.
- **A row says** the name as the pill does, then the gym, the location on its record or the size, and the angle a switch lands on (what the board was last set to on this phone). Two boards that would read the same get their size. The angle is never cut.
- **A tap** switches (`useSwitchBoard`, `source: 'home_switcher'`) and closes the sheet. On the board you're on it only closes. Nothing in the sheet moves but the mark, also while it closes. A switch lets go of a board that a climb was opened on, and a screen reader says the new board once the sheet is gone.
- **In a session** a move to another board at the same gym tells the crew, as the board presence sheet does (`useSessionBoardBroadcast`). A move to another place doesn't: the climber has left the crew's room. The session keeps running in both.
- **Which board?** The app opens the same sheet when several boards fit where the climber is standing ([gym arrival](../../product/gym-arrival.md)). That gym's boards lead it, the ones that fit first, and the board they're on heads the others. A pick goes on to Climbs, and closing it without one is a no for that visit. Climbs has a `HomeBoardSwitcher` of its own for this (`host="climbs"`), as a sheet belongs to its screen.
- **When it fails** the sheet stays open and says so under the bar. A toast would be behind it. A switch that a sign-out dropped says nothing.
- **Without a signal** it lists what it has read before. When it never read the climber's boards, it lists the ones downloaded to this phone and says why, or says that the others come back with the signal.
- **Large text:** from AX1 this gym's boards are rows too.
- **Height** (`switcher-sheet-height.ts`): its top edge opens at 57% of the screen, or higher in a short window, so that "Your other boards" shows with most of its first row. On iOS it drags to the large height. From iOS 26 such a sheet floats as a card, which the system draws smaller than the detent it is asked for, and the detent makes up for that. Material has only half and full height, so on Android the sheet follows its list up to that 57%, with the drag handle, the header and the navigation bar in it, and a longer list scrolls.
- **Closing:** the store goes `closing` → `closed` when the sheet has left the screen, whoever closed it. When iOS is slow it waits for that (`whenGone`), for at most `LATE_DISMISS_HOLD_MS` after the usual ceiling. A sheet closed from outside (`dismissAllAndWait`, for a video opened from a push) skips `closing`. The pill holds the last board until `closed`, so every way out has to end there.

### Jump back in

`components/home/jump-back-in/` leads Home with the way back to climbing. A session is an extra beside it, never a step before. `JumpBackInSection` has no shelf title, as the bar says where you are. **Climb** and **Session** are the first two tiles of its grid (`HomeActionTile`): Climb is filled, and the quick tiles under them are quiet. `HomeClimbTilesView` draws every state from props, `useHomeClimbTiles` fills them, and the stories are `dev/stories/home-climb-tiles--*`.

- **On a board:** **Climb** opens the Climbs tab on that board. At another gym it changes the board first, or asks which one, if the climber has not answered the card. Under that card it is less filled, so Switch is the one filled button. **Session** opens the Session tab; its screen reader label is "Start a session with crew".
- **Session running:** **Keep climbing**, and **Open session** with an amber dot and "14 sends · with Alex". The count is the live one, or `sessionSummary` until that arrives; with none to count it says "Live". The name is there when exactly one other climber is in. The line wraps, and is never cut. Ending a session stays on the Session tab.
- **Climbers here:** the Session tile says "N climbing here" beside an amber dot, when a live session of a followed climber or board is on this board. It counts the climbers in them. The tile still starts a session of your own, as with nobody here: joining theirs is on the crew rings. It reads what the crew rings asked for (`useFollowedLiveSessions(false)`) and asks for nothing itself, so it needs the rings on, somebody followed and a signal. Never while the climber is in a session.
- **No board, or a failed read:** a card in the place of the two tiles (`HomeBoardPromptCard`): a dashed outline with **Find your board**, or what went wrong with **Retry**. They do what the pill does.
- **Reading the board:** two grey tiles.
- **Large text:** one tile to a row from AX1, as the quick tiles. A word that would break mid-word ("Weiterklettern") starts a size smaller, then takes room from the art, so no title breaks in any language from 320pt up (`home-action-tile-layout.ts`).
- The board is `useHomeBoard()` (see the top of this page). It can be a board Home worked out from the climber's own before they picked one; Climb and Session then pick it first (`useActivateBoard`), so the next screen has it. When that can't be saved, a toast says so and Home stays.

#### The gym's Wi-Fi

`HomeWifiRow`, one row under Climb and Session: "Gym Wi-Fi · Sharma_Guest", with **Join** and ✕. It is text, not a tile, so the two tiles above it stay the way to climbing. It shows while the app knows the climber is at a gym that shares its network, after the gym arrival card has been answered, and is gone once they joined or closed it. The password is asked for on the tap. What it says and when is in [guest Wi-Fi](../../product/gym-guest-wifi.md#in-the-app). The stories are `dev/stories/gym-wifi-row--*`.

#### Your import

`HomeImportHero` is the way back into a video import. It sits under Climb and Session, never above them, and has no switch of its own. With no import and nothing waiting it draws nothing and reads no videos, only the count of what waits. `HomeImportHeroView` draws every state from props; the stories are `dev/stories/home-import-hero--*`.

It says the first of these that applies (`runHeroPlan`):

1. **Needs a look:** "4 need a look", how many the import filed, and **Carry on**, which opens Check. It counts the import's own videos that still have a question: `needLook` without what the climber skipped or left out. It shows as soon as the logbook is known, so also while other videos are still being checked.
2. **Coming in:** the import's title, what it does now and the bar. The whole card opens the wizard on Working. Offline the logbook can be unknown for days, so there is no count then, but once Check has a card to show the button is **Carry on** and opens that.
3. **A question** of the import, with Carry on.
4. **Failed:** what the import says, with **Try again** where its task has a `retry`, else **See the import**.
5. **All that waits:** once the last import has no questions, "N need a look" counts every video in review, from any import, also those of an import that was stopped. Carry on opens the review without a step, as a step would open the last import alone. What they skipped or left out in this import stays out of the count.
6. **Stopped**, with See the import.
7. **Done:** "23 videos saved", "6 sends ready to post" and **Post 6 sends**. With none to post the button is See the import. The words are those of the import's last page, not of its task, because closing the activity sheet clears a finished task. The pictures and the line of sends have their room before they are read, so the card keeps its height.

**The ✕** is on every state but coming in and a question. It hides the card until the next import (`hidden-import-card.ts`): one value in MMKV, with the library it is for and the id of the import. The videos stay under Your videos, and nothing brings the card back before that, also not what still waits. A new import takes the value away wherever it was started (`followNewImports`). On an import that is over, the ✕ also clears its task.

| | Restart or OTA reload | Sign-out |
| --- | --- | --- |
| Coming in, a question, needs a look | Come back from the import's journal, for 7 days after it started. What was skipped or left out stays that way | Gone with the account's session. The journal goes too, so what is in review counts as waiting after the next sign-in |
| All that waits | Comes back, counted from the library. After an import that was over, that includes what was skipped there | Comes back with the same account |
| Done, with its sends to post | Comes back while the latest finished import has sends to post. Includes videos labelled by hand and split clips. Anything waiting in review comes first. | Gone |
| Failed, stopped | Gone. Videos that did come in count as waiting | Gone |
| Hidden with the ✕ | Stays hidden | Forgotten, so the card can show again |

After a start the card waits until it is known whether the last launch left an import (`importPipeline.isResumeSettled`), so a count never shows for a moment before the import itself.

- No button here is ever filled: Climb is the one filled button of the first screen.
- At most three pictures, each an `AttemptStill`, which hides it from session replays.
- It follows the import run (`import-wizard/HomeRunHero.tsx`, loaded only once there is one). Without a run it counts what waits in review. It hides while other videos come in, as "Running now" has those; with `long-tasks` off there is no such row, so it stays. The browser app has no imports.
- "Running now" leaves out the import that has this card; see [long-running tasks](../long-running-tasks.md#where-tasks-show).

#### Quick tiles

`HomeQuickTiles` sits last in Jump back in, under Climb and Session and the import card. Without an import the two read as one grid, 8pt apart. Four tiles, two to a row, one from AX1 up; `QuickTile` and `QuickTileGrid` are the ones Discover's quick grid draws. None is filled: Climb is. `HomeQuickTilesView` draws them from props, and the stories are `dev/stories/home-quick-tiles--*`.

| Tile | Shows | Opens | Left out |
| --- | --- | --- | --- |
| Top project | The climb on its board, its name (two lines) and grade. The grade is the one they logged last, else the climb's own. It has its own line, so it is never cut | The climb, as a Back to your projects row does | No project, or neither the phone nor the server knows its board |
| Climb later | Its cover and title. The count is in the screen reader label only, and never "0 climbs" | The Climb later list | Signed out, or a server without Climb later. Kept while the saves load |
| At your level | Its cover | The At your level smart list, which follows the biggest board the climber has, not always the board in the bar | Signed out |
| Your videos | A video glyph | `/my-attempts` | Signed out, or a build without the video library |

**No holes, and tiles never move under a thumb** (`home-quick-tile-slots.ts`). The tiles there are fill the grid in a fixed order, and with an odd number the last one is as wide as the row. A tile still on its way (the top project's logbook or board, the video library opening) has a grey box in its place, unless it was not there last time (`src/lib/home-quick-tiles-memory.ts`, one account, on the phone only, dropped at sign-out). One that turns up without a box waits until Home or the app next comes to the front, and so does a first project logged while Home is open. One that is not coming closes up at once, or when the finger on Home lifts (a lift that got lost counts after 5 seconds, or when the app is left).

**Reads.** The projects come from the phone's logbook and the count from the phone's saves. When the phone's board catalogue does not know the top project's climb, the one `homeProjectAttempts` query Back to your projects uses can go to the server; with that section hidden, only the top project is looked up.

Both lists are pushed with `{ withAnchor: true }`. A tap sends `Home Section Tapped { section: 'jumpBackIn', target: 'topProject' | 'climbLater' | 'atLevel' | 'yourVideos' }`.

**New beta on the project tile** (#8250). While the top project has videos by others that the climber has not watched, its tile has a short **New** pill on the grade line, read as "New beta". `useProjectNewBeta` asks what New beta for your projects asks, under the same query key, so the two make one request. It also works with that section off. No project tile, no signal or no right to watch: nothing is asked. A tap on the tile still opens the climb. The mark goes once the server has a watch of every one of the project's unwatched videos; watching only some of them leaves it. Without a watch history the server can't know, so opening the project from the tile marks it on this phone, the same mark the section keeps.

### New beta for your projects

`HomeProjectBetaSection` (#8250), on by default right after Jump back in. It draws nothing, not even a title, when nothing is new.

- Asks `climbVideoCounts` once for the ten projects tried last, with the last try of each as `since`, or a later mark on this phone. The rules for what is new are in [the video feed](../../product/video-feed.md#new-beta-for-your-projects).
- The project with the newest unwatched video is a card: its still, grade and angle, "12 tries over 3 sessions", how many videos are new, up to three climbers and **Watch**. A session is a day with a try on it. **Watch** is as wide as the card and tonal, as Climb is the one filled button. At most two more projects are rows under it. From text size 1.35 the words go under the still.
- The still, Watch and a whole row play the videos. The name on the card opens the climb in the play drawer.
- Climbers without a name are in the number only.
- Signed out, not allowed to watch videos, or switched off: nothing is asked for.
- `useProjectNewBeta(project)` answers the same for one project, for the mark on the quick tile (see Quick tiles). It shares the request. A climb that was merged answers under both of its uuids.

Taps send `Home Section Tapped` with `section: 'projectBeta'`, `target: 'watch' | 'climb'`.

### Fresh beta

A horizontal shelf of community beta videos, off by default except where there is a video feed. It reads `recentBetaLinks(limit: 20, boardType, layoutId)` through `useRecentBetaLinks`: with a home board (the one in Home's bar) it keeps to that board type and layout and names the board type ("Fresh beta on your Kilter"); on a spray wall it is filtered the same way but titled plain "Fresh beta"; with no home board it is every board ("Fresh beta"). The server does the layout filter, so there is no over-fetch. Each card is the shared `HostedVideoCard` or `BetaVideoCard` at the `large` size, 130×231 (opens the video). Under it: the climb name and grade, the climber and angle, and likes and replies when there are any (`HomeBetaCaption`); a tap on those words opens the climb in the player. The links come without a grade, so `useLinkGrades` asks `climbStatsForClimbs` once per board type for all of them, signed in only; without an answer the card has its name and no grade. One page, at most 20, in a horizontal `FlatList` with fixed `getItemLayout`. It mounts after Home's first focus and asks once the home board has resolved. It has no fold-away chevron: the Home switch hides it.

For climbers who can watch hosted videos, on a board whose type has a [video feed](../../product/video-feed.md#in-the-app), the shelf is on by default, leads with the videos posted on Boardsesh and has **Watch all**. That default is never stored (`changingDefaults` in `section-layout-store.ts`): a stored layout only has a switch for Fresh beta once the climber used it themselves.

Hidden, or before Home's first focus, it asks for no videos (`FreshBetaGate` still asks whether there is a feed, unless the climber switched it off). Videos opened here report `Beta Video Opened { source: 'home_fresh_beta' }`; the shelf sends no `Home Section Tapped`.

### This week

`HomeWeekSection` (#7690): a card with its title and the weeks running inside, seven dots with the letter of their day (today has a ring), sessions and sends, the hardest send, weeks running (from the second week) and at most one record line. It is weekly on purpose: no day reads as missed, nothing compares with last week, and nothing is negative. An empty or long-quiet logbook shows one start line in place of the dots. From text size 1.35 the weeks running go under the title, and both wrap.

It is built from the ticks on this phone (`useWeekSummary`), so it asks the server nothing and works with no signal. Nothing is drawn while signed out, while the read loads, or while a first sync is still filling the logbook. A tap on the record line opens that climb in the play drawer and sends `Home Section Tapped { section: 'week', target: 'record' }`.

### This week on your {board}

`HomeBoardWeekSection` (`src/components/home/board-week/`, #8257): **Trending** and **New** on the board in Home's bar, a shelf of three climbs each. The title names the board type ("This week on your Kilter"). What goes on each list is in [the lists](../../data/trending.md#the-lists).

- **Request:** one `weekOnBoard` with the board, its size, the angle and `limit: 3`, never batched with another query, so a server that does not know it costs Home only this section. It is kept for 15 minutes and not retried. Pull to refresh asks again, and so does a logged send, which takes its climb off; a send logged on another tab waits until Home is in front (`subscribed`). An angle change keeps the cards up while the new ones load; another account, board or size never shows them.
- **A card:** the art, the name, the grade at the climb's most climbed angle (which it names when that is not the board's), a tag when there is one (Your project, In your range, A step up, At your best), then one line on why: up to three followed climbers who logged it, or else how often it was climbed (climbers from our logs or ascents from every app, as `countKind` says). Trending counts over the list's 7 or 28 days and gives the usual; New counts everything since the climb was set. VoiceOver reads both. The words are "logged it" and not "sent it" or "tried it": the server says who has it in their logbook, not whether they sent it.
- **A tap** opens the climb in the play drawer at the board's angle. **See all** beside a list's name opens the whole list as a smart playlist (`RECOMMENDED_TRENDING` or `RECOMMENDED_FRESH`), pushed `withAnchor` with `boardUuid`, `sizeId` and `angle`, so it is the same board's list.
- **Nothing is drawn or asked** while the section is hidden, signed out, with no board or one still resolving, when the stored board could not be read, or on a spray wall. Nothing is drawn while loading, after a failed request (a server without the query included), or when both lists are empty. One empty list leaves the other. Trending stays empty until the nightly job is switched on. With no signal, only an answer already read this launch shows.

Taps send `Home Section Tapped` with `section: 'boardWeek'`, `target: 'trendingClimb' | 'newClimb' | 'trendingAll' | 'newAll'`.

### At your gym

`HomeGymSection` (`src/components/home/gym/`), on by default. It is about the gym of the board on Jump back in's card (`useHomeBoard`, then `boardGymLink`), so its title, "At {gym}", changes with that board. **See gym** opens the gym page, which comes back to Home. Top to bottom, each part only when it has something:

- **The gym's notice** (`GymNoticeCard`, [gym notices](../../product/gym-notices.md)): the words, "From the gym" and how long ago, never who wrote it. Its ⋯ reports it, or removes it for whoever may. A reported one goes at once.
- **Gym picks**: a shelf of covers (`GymPicksShelf`), or, with a single pick, one card over the whole width (`HomeGymPick`), as one cover would leave the rest of the shelf empty. For regulars too, unlike "New here?" on Climbs, so the ✕ on Climbs doesn't hide it here ([gym picks](../../product/gym-picks.md#home-shows-them-to-everyone)). With no notice above it, the shelf has the section's title and "Gym picks" is the line under it; the single card says it itself.
- **Climbed here today** (`gymToday`): up to five faces, two names and how many others, over the last 24 hours. A climber the server doesn't name is in the count and nowhere else. A tap opens the gym page.
- **The next comp on this board**, or the one that is on (`boardUpcomingComp`, the read Climbs shares), while `gym-comps` is on. **See the comp** opens it.

The section is only for a real gym. A home wall with a typed location has a gym on the server too (`createBoard` makes a private one), and the climber's boards don't say so. So the section first asks for the gym (`GetGym`, the gym page's own read and cache) and goes on only when `isGymForHome` says yes: listed, and public or run by somebody else than the board's owner, the server's `homeWallCondition`. No answer means no section.

Each part is one request, kept for 5 minutes (the comp for one), and one that fails leaves the others. The section waits for all of them and then draws once, so the feed under it moves once. Pull to refresh asks again for the gym and every part (`refreshHomeGym`). A home wall without a gym, a board still loading or unreadable, signed out and no signal: nothing is drawn and nothing is asked. A home wall with a typed location and a gym that took itself off the map: nothing is drawn, and only the gym is asked for. A gym with nothing going on draws nothing either; "Find a gym near you" is not repeated here.

Gym counts show as they are, however small: one climber today reads as one.

### Back to your projects

`HomeProjectsSection` (#7691): the three climbs tried last and never sent, the latest first, each with its grade and number of tries. The grade is the one they logged last, else the climb's own. The list comes from the ticks on this phone, so it is there with no signal and a send takes its climb off. Names, holds and boards come from the phone's board catalogue, else from one `homeProjectAttempts` read of the latest attempts. A climb whose board neither knows is a row that does nothing on a tap.

A row opens the climb in the play drawer. See all, beside the title, opens the Projects smart list. No project, or a logbook still loading, draws nothing. Taps send `Home Section Tapped` with `section: 'projects'`, `target: 'climb' | 'all'`.

### Climb later

`HomeClimbLaterSection` (#6002), on by default right after Back to your projects: the three climbs saved last that are not sent yet, on any board. What the list holds and what counts as sent is in [Climb later](../../product/climb-later.md).

- Each card is drawn on the climber's own board when the climb goes on it, else on the climb's. The board is under the grade only when the cards are of several boards, and "Saved at 30°" only then or when it is not the angle the climb opens at. VoiceOver always reads both.
- A tap opens the climb itself in the play drawer: at the board's angle on the climber's own board, at the saved angle on any other. That is the angle the list opens it at too.
- Climbs Back to your projects shows are left out, while that section is on Home.
- Beside the title is "See all", or "See all 12" when there are more than the cards show. The number is the whole list's, sent climbs included, as the list opens with those too.
- Nothing saved, every saved climb sent, signed out, or a server without the list: nothing is drawn, read or asked for.
- Which climbs are saved comes from the store the save buttons read, so a send or a removal takes a row off at once. Names and holds come from this phone (`['localSavedClimbs']`). Next come the list's cached pages, however old. Only when one of the first three is in neither does Home ask the server, for the first page alone, into the list's own cache entry (`useClimbLaterFirstPage`). It never refetches the pages the climber scrolled through.
- When the climber's board or its angle changes, the rows on screen stay until the new answers are in, with no signal too. Another account never sees them.
- While Back to your projects is on Home, the section waits for the logbook read, so no climb shows here and then moves up. It goes ahead when that read fails or the logbook on the phone is not complete.
- A Home stored before this section existed gets it switched on, unless the climber had switched everything off (see Everything off above).
- With no signal, a climb this phone has no copy of is left out and an older save takes the row. When it has none of them, the section is its title and See all: the list then says the climbs are not on this phone.

Taps send `Home Section Tapped` with `section: 'climbLater'`, `target: 'climb' | 'all'`.

### New benchmarks

`HomeNewBenchmarksSection`, on by default after Climb later. It reads `newBenchmarksForMe` (docs/data/new-benchmarks.md): climbs that became benchmarks in the last 30 days, fit the board's size and sets, and the climber has not sent, their grade range first. It asks for every board they own or follow, and boards that fit the same way share one shelf.

- A shelf of three large cards, the title in the board's own word: "New Verified climbs" on Kilter, "New benchmarks" elsewhere, "New on your boards" across a mix. Each card has the grade and the angle, then the word and the date it was marked; the setter is on the See all list and in the spoken label. Nothing is drawn over the climb.
- A card opens the climb in the play drawer at its marked angle, on the board's size and sets.
- When three cards do not hold everything (more than three new climbs, or more than one shelf), "See all N" is beside the title. It pushes `app/(tabs)/home/new-benchmarks.tsx` (`NewBenchmarksScreen`) in Home's stack. That screen asks `newBenchmarksForMe` for 50 climbs a shelf and lists every shelf in one FlashList: a header per shelf (its boards and "N new Verified climbs" / "N new benchmarks"), then its climbs as large-art rows (`NewBenchmarkClimbRow`), opening the same way. It is not the generated playlist, whose 100 newest marks per layout and angle would not match the shelf's count.
- Opening See all stores a seen mark for the shelves it shows, and only those (`newBenchmarksSeen:{viewerId}:{fitKey}` in its own MMKV instance, `src/lib/new-benchmarks-seen.ts`); the shelf stays hidden until a newer mark lands. When everything fits in the three cards there is no See all, and the header's "Mark as seen" stores the same mark, so a climber can always clear the shelf.
- Nothing is drawn while signed out, while loading, with no new climb, or once seen.

Taps send `Home Section Tapped` with `section: 'newBenchmarks'`, `target: 'climb' | 'all' | 'seen'`.

### At your level

`HomePlaylistsSection` (#7689): a shelf of Discover's cover cards (`PlaylistShelf`, `DiscoverSmartPlaylistCard`) with the Hidden gems, New and At your level smart lists (last, as it has a quick tile higher up), and **All playlists** beside the title, which opens Discover. A card says how many climbs, not a grade range: the server gives none for a smart list. The counts come from `mySmartPlaylistCounts`, the query Discover asks. Neither the counts nor the lists name a board, so both are for the biggest one the climber has. New is the exception: once This week on your {board} has its answer, the card shows that answer's `new.totalCount` and opens New on the board in Home's bar, as See all there does. It asks for nothing itself, so with that section hidden or empty New is like the other two. Until they arrive, or with no signal, the cards show without a count. Taps send `Home Section Tapped` with `section: 'playlists'` and the list's type, or `all`.

### Session

`HomeSessionSection`, hidden by default. While a session runs it shows the timer and **Open session**; else the last workout this phone ran. With neither it draws nothing, and it has no Start button, as Jump back in's Session tile has one. The timer comes from `sessionSummary` and stays hidden until the start time loads. Open session sends `Home Section Tapped { section: 'session', target: 'open' }`.

### From your crew

The crew feed lives in Home; there is no standalone Feed tab. `packages/mobile/src/components/feed/` supplies the top chrome and feed cards, and Home's FlashList virtualizes the feed. It is asked for only when signed in, after Home's first focus and while the Feed switch is on. The feed is always `crewFeed`: there is no filter, gym view or "Everyone" view. Loading, offline, failed reads and an empty feed stay distinct states. The empty state has a Find climbers button.

Find climbers (`/users/search`) also offers "Find a gym near you" while nothing is typed, except when the board picker opened it.

- Profile session history is `SessionsTab` in `packages/mobile/src/components/you/`. It is separate from the Home crew feed.
- Moderation is the root `/moderation` task, not a Proposals tab. Comment threads open their own entity sheets, and notification navigation follows [notifications](17-notifications.md).
- See [mobile performance](../react-native-performance.md) for virtualized rows and pagination, and [privacy](../../product/privacy.md) for who may read another climber's activity.

#### A session card

`SessionFeedCardView`, also in a profile's Sessions tab: who and where, then the totals (sends, flashes, hardest, duration, each only when there is one), the spread of grades on one line, the hardest send's board or its video, and Like and Comments in words. The art is 104×130 (`FEED_HERO_MEDIA`), as on a new-climb card, and the grade stands in a pill beside its angle. The totals and the social row wrap at large text, so a grade is never cut. The bookmark stands by the name (`bookmarkTop`).

#### Videos on a session card

A session card (`SessionFeedCard`) shows the hosted videos on the session's logs in place of its hardest send or its Instagram or TikTok link. The server sends at most 3, newest first, and the count of all ([what counts](../../product/logbook-sessions.md#videos-on-a-session-card)).

- `SessionVideosView` draws the newest one large and up to two more beside it, edge to edge in the card. The row is 220 pt high, and 320 pt on a card wider than 500 pt, for any number of videos and also before a still is in, so the feed never jumps. The large still is `largePosterUrl`, the full-size cover; the small ones are `posterUrl`.
- The hardest send is not on such a card. Its grade is still among the totals.
- Under the stills are the climb of the large video, its grade and its angle, with the Climb later bookmark for that climb. The name gives way, never the grade. A tap opens the climb and holding it has the climb's menu. The climb comes from the session's hardest send where that is the same one, else from `useVideoClimb`: this phone's boards, then the server. Until it is known there is no menu.
- A tap on a still plays that video. Swipes go through the session's videos on the card, then its climber's others.
- With more in the session, the last small still says "+N" and opens the session, as the top of the card does. It never starts the player, which can't get to the videos of the session's other climbers.
- Each still is a button that says whose video it is, the climb and the length, or how many more there are. Every still is in a `PostHogMaskView`.
- A card without videos has the featured link, else the hardest send. That is every card in a build without the video player, in the browser, and in a profile's Sessions tab, whose query doesn't ask for videos. Cards with videos have a type of their own in the list (`getItemType`).
- One that was deleted, reported or blocked on this phone goes at once (`goneVideos`), and the feed is asked again with the other lists of videos (`refreshVideoLists`).
- The links to the stills end on a whole hour, one to two hours after they were signed, and within the hour the server gives the same link again. So `crew-posters.ts` refetches the feed only once its first page is an hour old: as they come back to Home, and when a still does not load. A younger still that did not load gets another try at its own link when Home, the app or the connection is back.

### In every layout

- A hidden section is not mounted, so its queries never start. A hidden feed asks for nothing, shows nothing even with pages still cached, and never pages.
- Nothing that asks for data mounts before Home's first focus (`useHasBeenFocused`), so launching on Climbs costs Home nothing. Boxes stand in for the first sections until then (`HomeSectionPlaces`).
- Jump back in always offers Start, so the Session card doesn't.
- The bar and its buttons stay in every layout, so notifications and find climbers stay with everything else switched off.
- Everything switched off leaves Jump back in and the Customize Home button.
- Pull to refresh refetches only the visible sections: live sessions and crew videos for the crew rings, the feed, `SESSION_SUMMARY_QUERY_KEY` for Jump back in and Session, `SMART_PLAYLIST_COUNTS_QUERY_KEY` for Playlists, `RECENT_BETA_LINKS_QUERY_KEY` and the first page of the video feed for Fresh beta, `climbVideoCounts` for New beta for your projects and the project tile's mark, `newBenchmarksForMe`, `weekOnBoard` for This week on your board, and the gym and each of its parts for At {gym}. Climb later follows the phone's saves and is not pulled either. Only a pull shows the spinner (`usePullRefresh`): until the feed is in while the feed shows, without it until the sections' refetches settle. A refetch the app starts itself shows none, because on iOS that moves the list.
- `testID="home-screen"` and the screenshot smoke marker stay in every layout.

### Customize Home

The **Customize Home** button opens a `ModalSheet` (`HomeCustomizeSheet`), like the climb's View options: a switch per section, ↑/↓ arrows for those above the feed (`SectionLayoutList` in a `BottomSheetFlatList`), Show all and Focused at the head of the list (they scroll with it, so the switches stay reachable at the largest text), Restore defaults under the list. Choices apply at once and Home redraws behind the sheet. The feed row has a switch and no arrows, in its own group; Jump back in has arrows and no switch.

Two notice rows come first, with a switch and no arrows, in the order they win the notice slot: **Your logbook import** (`homeLogbookImportCardShown`, only while `logbook-import-onboarding` is on) and **Your year recap** (`homeYearRecapCardShown`, only while `profile-summary` is on). Both are on by default, so a hidden one turns on again with Show all or Restore defaults. Switching the year recap off hides Home's copy only; the Profile's card and its ✕ are unchanged.

Settings › Home (its own page beside Board and Climbs & grades, QA on #6546) starts with "Open the app on" (Climbs | Home, #6536), then the sections with their switches and ↑/↓ arrows, the feed as a switch on its own, then Show all, Focused and Restore defaults. The page is the native form (#6477) except for one hosted row: the native form has no reorderable row, so the movable sections are the sheet's `SectionLayoutList` rows inside a full-bleed `custom` row (`SectionLayoutFormList`), sized from what it draws so Dynamic Type grows it. That one row is an exception to the settings-form rule (#6480) that Marco asked for. Android has no such row: its Compose form drew no hosted React Native row on a Pixel 8 Pro (QA on #6546), so there each section is a native switch in the saved order with native ↑/↓ buttons before its label, on the page itself. The root row's value names the matching preset: Default, Focused or Custom. The page, the sheet and Home read and write the same store, so a move in one shows in the others. Both surfaces share `useHomeSectionControls`, and both sheets of this kind (Customize Home and the climb's View options) are built from `SectionLayoutSheet.tsx`.

Every edit reports `Setting Changed { page: 'homeScreen', key, value }`: a switch is `key: <section id>, value: <boolean>`; a move is `key: 'moveUp' | 'moveDown', value: <section id>`; a preset is `key: 'preset', value: 'showAll' | 'focused' | 'default'`. No new event.

### Storage

`homeSectionsStore` in `packages/mobile/src/lib/home-sections.ts` is a `createSectionLayoutStore` over the MMKV settings key `homeSectionsV2` (`SectionLayoutRecord | null`, through `settingsLayoutStorage`). It is synchronous, so Home knows the layout before its first frame. A layout equal to the defaults is stored as `null`, so a climber who never customised follows a later release's defaults; a section added later slots in where the defaults put it. The record is per device and survives sign-out; Reset all settings clears it. Older bundles ignore the key.

The key before Home v3 was `homeSectionsV1`. The first launch without a V2 value fills it from V1 before the first frame (`importSettingOnce`, `src/lib/home-sections-migration.ts`), once, and never writes V1 again. Everybody gets the new order. What a climber had switched off stays off, with Climbing now's switch carried to `rings` and Fresh beta's kept either way. A section that was on says nothing about a choice, as V1 stored every switch, so it takes its new default; that is also why Session goes off. V1's `board` (Your board) is gone: the pill in the bar and Jump back in take its place. A climber who never customised Home stays on `null`, the defaults.

Screenshot builds start every launch on the default Home and never save an edit, so captures stay identical across runs on the same simulator. An edit still applies for the rest of that launch, so a capture can show a customised Home.

The pure rules (order, visibility, `lockedLast`, `pinned`, the everything-off rule, unknown ids) live in `src/lib/section-layout.ts`; the play drawer's View options uses the same code (see `docs/mobile/mobile-sheets-vs-routes.md`).

### Offline

| Section      | Data                                             | Offline                                                                                  |
| ------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Jump back in | active board and queue session id (local); `sessionSummary` | Climb works. The stored board has no name or gym, so they come from the climber's boards when those are cached; without them the card says the board type and size. The send count waits for the server |
| The gym's Wi-Fi | The phone's visit; `gymGuestWifi` (network)     | A row that is there already stays, and Join says it needs signal for the password. Nothing new |
| Your import  | the import run, its videos and its task (local)  | Shows as online; the import says itself what it waits for |
| Session      | queue session id, last workout (local); `sessionSummary` | The card shows; the timer stays hidden until the start time loads             |
| Climb later  | The phone's saves, `['localSavedClimbs']`        | Climbs on this phone; with none of them, See all only                                    |
| Playlists    | `mySmartPlaylistCounts` (network)                | Cards show without counts; each list shows its own offline state                          |
| Your crew now | `followedLiveSessions` and `crewVideoRings`      | Nobody as live; the video rings already read this launch, else nothing                   |
| This week | The phone's ticks (local) | Shows as online |
| Back to your projects | The phone's ticks and catalogue; `homeProjectAttempts` | Shows; a climb the phone does not know reads as unknown |
| This week on your board | `weekOnBoard` (network) | An answer read earlier this launch, else nothing |
| New beta for your projects | `climbVideoCounts` (network) | Nothing drawn, no request |
| New benchmarks | `newBenchmarksForMe` (network) | An answer already read, else nothing |
| At your gym  | `gym`, then `gymNotice`, `gymPicks`, `gymToday`, `boardUpcomingComp` (network) | Nothing drawn, no request |
| Fresh beta   | `recentBetaLinks` and `climbVideoFeed` (network) | A "No signal" or "Offline mode is on" row, no request; server trouble shows Retry        |
| Feed         | `crewFeed`                | The existing `OfflineState` placard                                                      |

### Navigation

- Climb and Keep climbing → Climbs tab. Reports `Home Climb Tapped { board_name, has_session }` once the board is picked
- The board pill → the board sheet; Find your board → the board picker (`/boards`). The pill reports `Home Board Pill Tapped`
- A board in the board sheet → switches, and stays on Home. Reports `Board Swap Completed` or `Board Swap Failed` with `source: 'home_switcher'`. Its search and + → the board picker
- Session, with or without "N climbing here" → Session tab (`/(tabs)/record`). Reports `Start Session Prompt Tapped { surface: 'home_board_card', variant: 'home_board_card' }`, with the other Start invitations, and `Home Section Tapped { section: 'jumpBackIn', target: 'start' }`
- Open session → Session tab. Reports `Home Section Tapped { section: 'jumpBackIn', target: 'open' }`, or `section: 'session'` from the Session section
- The gym's Wi-Fi → Join asks the phone to join, and a toast says how it went. Reports `Gym Wi-Fi Join Finished { surface: 'home', outcome }`, and its ✕ `Gym Wi-Fi Row Dismissed`
- Your import → the import wizard on the step it is at (a new import started there reports `Video Import Started { surface: 'home' }`), or the page that posts sends. Reports `Home Section Tapped { section: 'jumpBackIn', target }`: `importCheck`, `importWorking` or `importDone` for what it opens, `post` for Post N sends, `importRetry` for Try again and `importHide` for the ✕
- Playlists → `/(tabs)/discover/smart/[type]` with `source: 'home'` (`Smart Playlist Opened`), pushed `withAnchor` onto the Discover stack's `index` (`unstable_settings` in `app/(tabs)/discover/_layout.tsx`). The JS tab bars (Android, iPad, browser) mount a tab on first visit, so without the anchor a Discover tab never opened this launch would hold only the list, and Back would leave Discover's main page unreachable. All playlists → Discover tab
- At your gym → the gym page, a pick's list (pushed `withAnchor`, as Playlists is), or the comp. Reports `Home Section Tapped { section: 'gym', target }`: `gym` (See gym), `pick` (beside `Gym Pick Opened { surface: 'home' }`), `today`, `comp`, and from the notice's ⋯ `noticeReport` and `noticeRemove`
- Crew rings → join preview (`source: 'home_rail'`), Record for the session this phone is in, or the video player. They report `Live Session Card Tapped { surface: 'home_rings' }` and `Home Section Tapped { section: 'rings', target: 'video' }`
- Find climbers (empty crew feed) → `/users/search`
- This week on your board → play drawer, or the whole list (`Smart Playlist Opened { source: 'home' }`)
- Feed cards → session detail, play drawer
