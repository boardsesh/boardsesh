export const smartPlaylistsTypeDefs = /* GraphQL */ `
  # ============================================
  # Smart (computed) Playlist Types
  # ============================================

  """
  A computed playlist generated from a user's logbook or favourites, or a
  recommendation computed from the catalog for the user's board.
  CREATED_CLIMBS is the owner's published work, including linked setter
  accounts, and is private to that owner. It supports board geometry scoping
  for playback but does not accept a sort/filter view.

  Logbook-derived:
  - FIVE_STARS: climbs the user has rated 5/5. Apps call it Liked Climbs.
  - MOST_REPEATED: climbs the user has logged the most attempts on
  - PROJECTS: climbs with the most attempts that have never been sent
  - CLIMB_LATER: every climb the user favourited, newest first, sent or not.
    Private to that user: anyone else gets an empty list. It is never in
    mySmartPlaylistCounts, since apps from before it cannot read the value:
    LIKED_CLIMBS there is its count.
  - LIKED_CLIMBS: the same list, under the name older apps ask for. As private.

  Recommendations (ranked within climbs that fit the user's biggest board,
  excluding ones they've already sent):
  - RECOMMENDED_CROWD_FAVORITES: proven classics for the board (ascents × rating)
  - RECOMMENDED_HIDDEN_GEMS: highly rated but low-ascent climbs
  - RECOMMENDED_AT_LEVEL: with a boardUuid, climbs at the user's level on that
    board (myBoardLevel) and one grade up; without, near their hardest send anywhere
  - RECOMMENDED_TRENDING: climbs with at least twice their usual climbers lately
  - RECOMMENDED_FRESH: set in the last 30 days, with 3 ascents or by a setter the
    user follows, most ascents first

  The last two are weekOnBoard's full lists. They leave out only climbs the user
  sent, not their projects, and with a boardUuid they start at the user's level
  there. RECOMMENDED_TRENDING is never in mySmartPlaylistCounts.
  """
  enum SmartPlaylistType {
    FIVE_STARS
    MOST_REPEATED
    PROJECTS
    LIKED_CLIMBS
    CREATED_CLIMBS
    CLIMB_LATER
    RECOMMENDED_CROWD_FAVORITES
    RECOMMENDED_HIDDEN_GEMS
    RECOMMENDED_AT_LEVEL
    RECOMMENDED_TRENDING
    RECOMMENDED_FRESH
  }

  """
  Metadata about a smart playlist (the user it belongs to + counts).
  """
  type SmartPlaylistMeta {
    "Smart playlist type"
    type: SmartPlaylistType!
    "User the playlist was generated for"
    userId: ID!
    "Display name of the user"
    userName: String!
    "Avatar URL of the user (or null)"
    userAvatar: String
    "Total number of climbs in the playlist. Under a view, read it from page 0: there it is the climbs the list shows with no view filter applied; a later page of a filtering view carries the filtered count."
    climbCount: Int!
  }

  """
  Result of a smart playlist query.
  """
  type SmartPlaylistResult {
    "Playlist metadata"
    meta: SmartPlaylistMeta!
    "Page of climbs with full data"
    climbs: [Climb!]!
    "Total number of climbs. Under a view, the climbs that match its filters. For a RECOMMENDED_ list this can be more than the pages hold: they stop once 500 climbs are passed."
    totalCount: Int!
    "Climbs the playlist shows with no view filter applied. Set on page 0 of a view that carries a filter; null otherwise (a sort alone, and later pages)."
    unfilteredCount: Int
    "Whether more pages are available. Read this, not totalCount, to know when to stop."
    hasMore: Boolean!
    "RECOMMENDED_TRENDING and RECOMMENDED_FRESH: how far the list had to look. Null on every other list."
    step: WeekOnBoardStep
    "RECOMMENDED_TRENDING and RECOMMENDED_FRESH: why each climb is here, in the order of climbs. Null on every other list."
    reasons: [WeekOnBoardReason!]
  }

  """
  Input for fetching a smart playlist.
  """
  input GetSmartPlaylistInput {
    "Smart playlist type"
    type: SmartPlaylistType!
    "User whose logbook (or board) to compute from"
    userId: ID!
    "Filter to a board type (optional)"
    boardName: String
    "Recommendation: the board (uuid) to recommend for, one the user owns or follows"
    boardUuid: String
    "Recommendation board-size override (the size the user is browsing)"
    sizeId: Int
    "Recommendation board-angle override"
    angle: Int
    "Active board type, for the view's active-board filters. Needs activeAngle."
    activeBoardName: String
    "Active board's wall angle, for the view's active-board filters. Needs activeBoardName."
    activeAngle: Int
    "Active board layout, for the view's active-board filters. Needs activeBoardName."
    activeLayoutId: Int
    "Active board size, for the view's active-board filters. Needs activeBoardName."
    activeSizeId: Int
    "Active board's comma-separated set IDs, for the view's active-board filters. Needs activeBoardName."
    activeSetIds: String
    """
    Sort and filters, on the logbook lists and Climb later only (FIVE_STARS,
    MOST_REPEATED, PROJECTS, CLIMB_LATER, LIKED_CLIMBS). The RECOMMENDED_* lists
    are already ranked for the climber and reject a view with BAD_USER_INPUT.
    Omitted means the list's own order with no filter. The position sort is the
    list's own order: latest five-star climb first, most attempts first, or most
    recently saved first. added is when the climb entered the list where the list
    records it (the save on Climb later), and the list's own order elsewhere.
    Grades and stats read the angle each row displays: activeAngle on
    activeBoardName's board type, else the angle the climb was saved at on Climb
    later, else the most-ascended angle (the lower angle on a tie).
    """
    view: PlaylistClimbViewInput
    "Page number"
    page: Int
    "Page size"
    pageSize: Int
  }

  """
  Climb count for a single smart playlist type (used to render library cards).
  """
  type SmartPlaylistCount {
    "Smart playlist type"
    type: SmartPlaylistType!
    "Number of climbs the smart playlist would contain"
    count: Int!
  }
`;
