/**
 * Beta videos posted to a climb (docs/operations/hosted-beta.md). Everyone who
 * may see the climb may watch a published video. Its log has a separate audience.
 */
export const climbVideosTypeDefs = /* GraphQL */ `
  enum ClimbVideoState {
    "Parts of the file are still missing."
    UPLOADING
    "All of the file is there and is being prepared."
    PROCESSING
    "Ready to watch."
    READY
    FAILED
    "Deleted. This id never comes back."
    REMOVED
  }

  "Why a video failed. EXPIRED: not all of the file arrived within a day. INTERNAL: our fault."
  enum ClimbVideoFailure {
    TOO_LONG
    TOO_LARGE
    UNREADABLE
    NO_VIDEO
    TIMEOUT
    EXPIRED
    INTERNAL
  }

  "What this viewer can do with beta videos right now. Signed out, only watching can be open."
  type ClimbVideoAccess {
    "Posting is open to this climber. They may still have to accept the rules first."
    canPost: Boolean!
    canWatch: Boolean!
    """
    The same as canWatch: whoever can watch has the comments. Signed out they can be read
    and not written. Whoever writes one has to accept the rules first, as for a video.
    """
    commentsOpen: Boolean!
    "Whether they accepted the rules for videos that count now."
    rulesAccepted: Boolean!
    "The version that counts now. Send it with acceptClimbVideoRules."
    rulesVersion: Int!
  }

  """
  A video and where it goes. Times are milliseconds on the clip's own clock. The
  part that is kept can be 60 seconds, measured generously as 61.
  """
  input PostClimbVideoInput {
    "The author was told the published video is public even on a private account. Does not change the log."
    confirmPublicBeta: Boolean
    "Made by the phone: a lower-case UUID. The same id with the same input is the same video."
    id: ID!
    boardName: String!
    climbUuid: String!
    angle: Int!
    isMirror: Boolean!
    "Size of the file the phone will send."
    bytes: Int!
    "Null is the start of the clip."
    trimStartMs: Int
    "Null is the end of the clip."
    trimEndMs: Int
    muted: Boolean!
    "The picture for the cover. Null lets the server choose."
    coverAtMs: Int
    """
    The board in the video. One that does not fit the climb, or that this climber may
    not use, is saved as none. It is not a part of which video this is: only the first
    request saves it, and setClimbVideoBoard changes it.
    """
    boardUuid: ID
    """
    The size of the wall, from wallSizes of climbVideoBoards, for a climber who names no board.
    One that does not fit the climb is saved as none. An error together with boardUuid.
    Like the board it is no part of which video this is.
    """
    wallSizeId: Int
    """
    The log the video goes on. The phone may name one that it hasn't sent yet. One that is
    somebody else's or of another climb is swapped for the log that fits best, or for none.
    Like the board it is no part of which video this is, and setClimbVideoLog changes it.
    """
    tickUuid: ID
  }

  "Where the parts go. The links work for a day and give access, so never save them."
  type ClimbVideoUpload {
    id: ID!
    state: ClimbVideoState!
    "Null unless FAILED."
    failure: ClimbVideoFailure
    "Bytes in every part but the last."
    partSize: Int!
    "One link per part, in order. Empty once nothing is left to send."
    urls: [String!]!
    "Numbers of the parts that arrived, counted from 1."
    uploadedParts: [Int!]!
  }

  type ClimbVideoClimber {
    id: ID!
    displayName: String
    avatarUrl: String
  }

  "Who gets to see the name of a board on a video. Everybody else sees no more than the type of board."
  enum ClimbVideoBoardViewers {
    EVERYONE
    "Climbers with access to the board, such as its followers or those it was shared with."
    WITH_ACCESS
    NOBODY
  }

  "A size of wall that a layout comes in."
  type ClimbVideoWallSize {
    id: Int!
    "The short name that board cards have, such as 12×14 or Full Wall, with the kit where two sizes of the layout have the same one: 10×12 · Full Ride. Not translated."
    label: String!
  }

  "The board in a video, for a viewer who may know."
  type ClimbVideoBoard {
    uuid: ID!
    name: String!
    "Null when nobody but the climber sees the name."
    gymUuid: ID
    gymName: String
    "Who else sees this name. For the climber: null on somebody else's video."
    seenBy: ClimbVideoBoardViewers
    """
    Only from climbVideoBoards, to group the boards by it. Null on a video, for a Spraywall,
    and for a size that the catalogue doesn't have.
    """
    wallSize: ClimbVideoWallSize
  }

  "What a climber can pick from for a video of one climb."
  type ClimbVideoBoardChoices {
    """
    Boards that fit the climb, also by their size: their own, those they follow, those they opened
    before and those of sessions they joined, the last used first. At most 50.
    Also what they logged it on (see loggedOnUuid), and those of alsoBoardUuids that they may use:
    the limit never leaves these out. The one that is on their video of this climb now is there
    whatever its size, when alsoBoardUuids has it.
    """
    boards: [ClimbVideoBoard!]!
    """
    The one of the log in tickUuid, when they may use it. Otherwise the one of their newest log of
    this climb in the past week, and null when that log has no board.
    """
    loggedOnUuid: ID
    """
    Sizes of the climb's layout that the climb fits on, for a climber who names no board: those
    they log on most first, then those of their other boards, then the rest. It is no suggestion:
    never pick one for them. Null when there is nothing to choose, as on a Spraywall or a layout
    with one size.
    """
    wallSizes: [ClimbVideoWallSize!]
  }

  "A beta video on a climb. Only its own climber ever sees one that is not READY."
  type ClimbVideo {
    id: ID!
    boardName: String!
    climbUuid: String!
    "Null when the viewer can't open the climb, such as an own video on a wall that is private now."
    climbName: String
    "The climb's layout, to open the climb with. For a Spraywall that is the wall. Null when the viewer can't open it."
    layoutId: Int
    "The grade climbers gave the climb at this angle, such as 6c/V5. Null without one, or without the climb."
    difficulty: String
    angle: Int!
    isMirror: Boolean!
    state: ClimbVideoState!
    "Null unless FAILED."
    failure: ClimbVideoFailure
    isMine: Boolean!
    climber: ClimbVideoClimber!
    postedAt: String!
    "The part that was kept, once the video is READY. So are the sizes, which are of the largest file."
    durationMs: Int
    width: Int
    height: Int
    hasAudio: Boolean
    "A small cover. The link gives access and ends, so never save it. Null when there is nothing to watch."
    posterUrl: String
    "The same cover in full size, for one that is drawn large. It is there, and ends, together with posterUrl."
    largePosterUrl: String
    "Where it was filmed. Null when nobody said, or when this viewer may not know."
    board: ClimbVideoBoard
    """
    Only ever true on your own: it names a board that you can't open any more, and others
    may still see that name. board is null then. setClimbVideoBoard takes it off.
    """
    namesLostBoard: Boolean!
    """
    The size of the wall, when its climber gave that and no board. For everybody who may watch the
    video. Null with a board, also one that this viewer may not know about, and null when the
    viewer can't open the climb. The layout is the one of the climb.
    """
    wallSize: ClimbVideoWallSize
    """
    The log it is on, when this viewer may read that log. Null without one, and for others
    when its climber goes unnamed on that wall. The log and its videos share one thread.
    """
    logUuid: ID
    """
    Instagram and TikTok posts that this climber added to the same climb, and that betaLinks
    gives this viewer too. Show the video and leave those cards out: it is the same send. Empty
    for one that is not ready or is taken down, also for its climber: the links are back then.
    betaLinks keeps giving them, for apps and pages that have no player for this video. Only
    climbVideos, userVideos, climbVideo, climbVideoFeed and sessionDetail look them up; elsewhere
    it is empty.
    """
    linksElsewhere: [String!]!
    "Everyone who liked it. Like and unlike it with vote: entityType climb_video, the id, value 1."
    likeCount: Int!
    "Whether this viewer liked it. False signed out."
    viewerLiked: Boolean!
    """
    How many comments and replies this viewer can read under it. 0 while commentsOpen is
    false. Read them with comments: entityType climb_video, and the id.
    """
    commentCount: Int!
  }

  "Links to one video. They give access until they end, so never save or share them."
  type ClimbVideoPlayback {
    "For watching. Adapts to the connection."
    hlsUrl: String!
    "One file in the largest size up to 1080, for saving or for playing two videos side by side."
    mp4Url: String!
    posterUrl: String!
    "At least an hour from now. Ask again after it. A video that is deleted or taken down ends its links sooner."
    expiresAt: String!
  }

  type ClimbVideoPlaybackItem {
    "The video that the links are for."
    id: ID!
    playback: ClimbVideoPlayback!
  }

  "Why a video is in the feed. The first one that fits. An app that doesn't know one says nothing about it."
  enum ClimbVideoFeedReason {
    "They tried the climb and never sent it."
    TRIED
    "They follow the climber."
    FOLLOWED
    "On their layout, within 5 degrees of the angle asked for and around what they send."
    YOUR_LEVEL
    YOUR_LAYOUT
    YOUR_BOARD_TYPE
  }

  type ClimbVideoFeedItem {
    video: ClimbVideo!
    reason: ClimbVideoFeedReason!
  }

  "One page of videos on many climbs (docs/product/video-feed.md)."
  type ClimbVideoFeed {
    items: [ClimbVideoFeedItem!]!
    "For the next page. Null on the last one."
    endCursor: String
    hasMore: Boolean!
    "Enough is posted on this type of board for a place on Home. With false there are no items."
    openForHome: Boolean!
  }

  "A climb to count the videos of."
  input ClimbVideoCountInput {
    boardName: String!
    "One from before the climb was merged with another works too."
    climbUuid: String!
    "ISO 8601 with a time zone, such as when they last tried it. newSinceCount counts from here."
    since: String
  }

  "The videos by others on one climb that this viewer may watch. All zeros when there are none."
  type ClimbVideoCount {
    boardName: String!
    "The uuid that was asked for."
    climbUuid: String!
    count: Int!
    "Those they didn't watch yet. The same as count when signed out, or with their watch history off."
    unwatchedCount: Int!
    """
    Those posted after since. The same as count without one. It goes by postedAt, so a video
    that this viewer could only watch later, such as one its climber said yes to days after
    it was filmed, doesn't count as new.
    """
    newSinceCount: Int!
    "The first of videos: the newest one they didn't watch, or the newest when they watched them all."
    newest: ClimbVideo
    """
    At most 3: those they didn't watch first, then the rest, each newest first. So the first
    unwatchedCount of them are the unwatched ones. linksElsewhere is empty. To open the climb or ask climbVideos, use
    the climbUuid of the video: for a merged climb it is not always the one asked for.
    """
    videos: [ClimbVideo!]!
  }

  "A climber this viewer follows, with the videos they posted in the last 14 days (docs/product/video-feed.md#crew-rings)."
  type CrewVideoRing {
    climber: ClimbVideoClimber!
    "When they posted the newest one that this viewer may watch."
    latestPostedAt: String!
    "Of all their videos in the 14 days, not only those in videos. With the watch history off, every one counts as unwatched."
    unwatchedCount: Int!
    "Which of videos are unwatched, in the same order. With the watch history off, all of them."
    unwatchedVideoIds: [ID!]!
    "At most 5, newest first. With more than that, unwatched ones get the places."
    videos: [ClimbVideo!]!
  }

  extend enum SocialEntityType {
    """
    A video on a climb, by its id. It takes likes and no downvotes. It takes comments, and
    replies to those but not to a reply. addComment and updateComment on one can fail with
    CLIMB_VIDEO_COMMENTS_OFF, CLIMB_VIDEO_RULES (accept the rules, then send the same
    again) and CLIMB_VIDEO_POSTING_STOPPED.
    """
    climb_video
  }

  # Not in the main list, because the app has no words for it yet and its test wants
  # them for every type there. Move it with those words (#9147).
  extend enum NotificationType {
    """
    To the climber who posted a video: somebody commented on it, or replied to a comment
    there. A reply to their own comment is a comment_reply, like everywhere. The climb is
    in the notification, and commentUuid says which comment.
    """
    comment_on_climb_video
    "To a climber: a friend filmed them, and the video goes up once they say yes. Gone once they answered."
    climb_video_for_you
    "To whoever filmed it: the friend said yes, and the video is theirs now."
    climb_video_approved
    "To whoever filmed it: there was no yes, and the video is deleted."
    climb_video_not_approved
  }

  extend type Query {
    climbVideoAccess: ClimbVideoAccess!
    "Videos on a climb: your own that are not ready first, then the newest. At most 50."
    climbVideos(boardName: String!, climbUuid: String!): [ClimbVideo!]!
    "A climber's videos in the same order. 50 at a time, at most 100."
    userVideos(userId: ID!, limit: Int, offset: Int): [ClimbVideo!]!
    """
    One video, as the lists give it: also your own that is not ready or is taken down.
    Null for any other that you can't watch, and that never says why.
    """
    climbVideo(id: ID!): ClimbVideo
    "Fails with CLIMB_VIDEO_UNAVAILABLE when there is nothing to watch, for whatever reason."
    climbVideoPlayback(id: ID!): ClimbVideoPlayback!
    """
    The links of climbVideoPlayback to several videos, in the order asked for and each video
    once. One with nothing to watch is left out. More than 10 ids is an error.
    """
    climbVideoPlaybacks(ids: [ID!]!): [ClimbVideoPlaybackItem!]!
    """
    Videos on climbs of one type of board, for this viewer: what they haven't watched
    first. The order is made with the first page and stays as it was then. At most 20 at a
    time, and 10 when first is left out. A cursor only works for the viewer, the board, the
    layout and the angle it came from, and is BAD_USER_INPUT with anything else.
    """
    climbVideoFeed(boardName: String!, layoutId: Int!, angle: Int!, first: Int, after: String): ClimbVideoFeed!
    """
    How many videos others posted on each of these climbs, in the order asked for. More
    than 20 climbs, or a since that is no time, is BAD_USER_INPUT. Two uuids of one merged climb both give all of its videos, so
    tell them apart by the ids of the videos and don't add the counts up.
    """
    climbVideoCounts(climbs: [ClimbVideoCountInput!]!): [ClimbVideoCount!]!
    """
    Climbers this viewer follows who posted videos in the last 14 days, on any type of board:
    those with something unwatched first, then whoever posted last. At most 20. Empty signed out.
    """
    crewVideoRings(first: Int = 20): [CrewVideoRing!]!
    """
    Which boards a video of this climb can name. At most 5 in alsoBoardUuids. tickUuid is the log that the
    video is for, of any age. One that isn't a log of theirs on this climb changes nothing.
    """
    climbVideoBoards(
      boardName: String!
      climbUuid: String!
      alsoBoardUuids: [ID!]
      tickUuid: ID
    ): ClimbVideoBoardChoices!
  }

  extend type Mutation {
    """
    Post a video to a climb, or ask how that is going. Send the same input again to
    get fresh links and the parts that are there. The server finishes the video by
    itself once the last part arrives. A new video fails with CLIMB_VIDEO_RULES until
    the climber accepted the rules: show them, then send the same input again.
    """
    postClimbVideo(input: PostClimbVideoInput!): ClimbVideoUpload!
    """
    The climber read the rules for videos and agrees. Once per version, and true
    again after that. Send the version from climbVideoAccess and the version
    of the displayed text bundled with this app. Missing or mismatched versions
    fail with CLIMB_VIDEO_RULES.
    """
    acceptClimbVideoRules(version: Int!, displayedVersion: Int): Boolean!
    "Delete your video for good. Also true when there is nothing to delete."
    deleteClimbVideo(id: ID!): Boolean!
    """
    Say on which board your video was filmed, or on which size of wall. The one replaces the other,
    and with neither, or with a board that does not fit, it says nothing. CLIMB_VIDEO_SIZE for a
    size that the climb does not fit on, and an error for both at once.
    """
    setClimbVideoBoard(id: ID!, boardUuid: ID, wallSizeId: Int): ClimbVideo!
    "Put your video on another log of yours of the same climb. CLIMB_VIDEO_LOG for any other log."
    setClimbVideoLog(id: ID!, tickUuid: ID!): ClimbVideo!
    """
    Take somebody's comment off your own video or your own log. Replies to it stay, under an
    empty place, as when its writer deletes it. The writer isn't told. True again after that.
    NOT_FOUND for a comment that is on neither.
    """
    removeCommentFromClimbVideo(commentUuid: ID!): Boolean!
  }
`;
