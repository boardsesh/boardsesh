export const HOME_EVENTS = {
  // A tap inside one of Home's sections (#7689). { section: 'rings' | 'jumpBackIn' | 'projectBeta' | 'week'
  // | 'boardWeek' | 'gym' | 'projects' | 'climbLater' | 'newBenchmarks' | 'playlists' | 'session' | 'yearRecap', target }: `target` names what
  // was tapped ('record', 'start', 'open', 'climb', 'all', or a smart
  // playlist's type). Projects 'climb' over shelf views is #7691's open rate;
  // newBenchmarks sends 'climb', 'all' and 'seen' (Mark as seen) (docs/data/new-benchmarks.md). Divide by Home
  // screen views for the share of Home visits that act on a section. yearRecap is the
  // December/January notice: 'play' (then Recap Played) or 'close'. Retired 'Add to Queue'.
  // jumpBackIn sends 'start' (Start a session with crew, #9611)
  // and 'open' (Open session). Its quick tiles send 'lastPlaylist', or 'logbook'
  // before they opened a playlist, 'climbLater', 'atLevel' and 'yourVideos' ('topProject' until 2027-01).
  // Its import card names the step it opens: 'importCheck', 'importWorking' or 'importDone'. Its buttons send 'post' (Post N sends), 'importRetry' (Try again) and
  // 'importHide' (the ✕, until the next import).
  // projectBeta (New beta for your projects, #8250) sends 'watch' and 'climb'.
  // boardWeek (This week on your board, #8257) sends 'trendingClimb', 'newClimb', 'trendingAll' and 'newAll'.
  // gym (At {gym}, #9611) sends 'gym' (See gym), 'pick' (with Gym Pick Opened), 'today' (climbed here
  // today), 'comp', and from the notice's menu 'noticeReport' and 'noticeRemove'. Never which gym.
  // rings sends 'video' for a crew ring that opened the player, with the ring counts; one of somebody on a wall is a Live Session Card Tapped.
  HomeSectionTapped: 'Home Section Tapped',
  // Climb or Keep climbing, the first tile on Home (#9611): one tap from Home to the
  // climb list. { board_name: the board's type, has_session: boolean }. Divide by
  // Home screen views for the share of Home visits that go climbing. Sent once Climbs opens,
  // so never for a board that could not be saved.
  HomeClimbTapped: 'Home Climb Tapped',
} as const;
