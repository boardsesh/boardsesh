/**
 * Reports about beta videos on a climb, and what comes of them
 * (docs/product/video-moderation.md). Only admins ever learn who reported.
 */
export const climbVideoReportsTypeDefs = /* GraphQL */ `
  """
  What is wrong with a video. The first three hide it for everyone until an admin
  has looked. All of them hide it from the reporter for good.
  """
  enum ClimbVideoReportReason {
    "The reporter is in it and didn't agree."
    DID_NOT_AGREE
    "Nudity, hate or abuse."
    ABUSE
    "Shows a child or private details."
    CHILD_OR_PRIVATE
    "Somebody else's video."
    NOT_THEIRS
    "The wrong climb, or not climbing."
    NOT_THE_CLIMB
    "Something else. Needs a note."
    OTHER
  }

  "Why nobody else sees a video."
  enum ClimbVideoRemovedReason {
    "Hidden for now, while we check a report. What the report says stays with us."
    CHECKING
    DID_NOT_AGREE
    ABUSE
    CHILD_OR_PRIVATE
    NOT_THEIRS
    NOT_THE_CLIMB
    OTHER
    "The owner of the Spraywall took it off their wall."
    WALL_OWNER
  }

  "Whether the climber can ask us to look again at a video that is taken down."
  enum ClimbVideoAppeal {
    AVAILABLE
    "They asked, and we haven't answered. Nothing is deleted until we have."
    WAITING
    "We looked again and it stays down. There is no second time."
    DECLINED
  }

  extend type ClimbVideo {
    """
    Set when nobody else sees the video any more. It is still READY, and its
    climber can still play and save it. Null for everybody but its climber, and
    in the admins' queue.
    """
    removedReason: ClimbVideoRemovedReason
    """
    When the files of a video that is taken down are deleted. Null while we check a
    report and while an appeal waits.
    """
    removedUntil: String
    "Null unless the video is taken down. Also null when the wall's owner took it off."
    appeal: ClimbVideoAppeal
  }

  extend type ClimbVideoAccess {
    "An admin stopped this climber posting. canPost is false too."
    postingStopped: Boolean!
  }

  enum ClimbVideoDecision {
    TAKE_DOWN
    LEAVE_UP
  }

  "One climber's report. For admins."
  type ClimbVideoReport {
    id: ID!
    reason: ClimbVideoReportReason!
    note: String
    "Null when the reporter deleted their account."
    reporter: ClimbVideoClimber
    "This report hid the video from everyone at once."
    hidVideo: Boolean!
    createdAt: String!
    "Null while the report waits."
    outcome: ClimbVideoDecision
    resolvedAt: String
  }

  "A video that waits for an admin, because of a report or because its climber asked for another look."
  type ClimbVideoReviewItem {
    "Its cover and playback work here also when it is hidden. removedReason is null when it is up."
    video: ClimbVideo!
    "Links that give access until they end, so never save or share them. Null while links can't be made."
    playback: ClimbVideoPlayback
    "Pass this with the decision. It goes up with every report, appeal and decision."
    revision: Int!
    "The first report or appeal that nobody has answered yet."
    waitingSince: String!
    "The ones that wait first, then the newest. At most 50."
    reports: [ClimbVideoReport!]!
    "How many climbers wait for an answer. 0 for an appeal alone."
    waitingReports: Int!
    "What the climber wrote with an appeal that waits. Their video.appeal is WAITING, also without a note."
    appealNote: String
    "An admin stopped this climber posting."
    postingStopped: Boolean!
  }

  type ClimbVideoReviewPage {
    items: [ClimbVideoReviewItem!]!
    "For the next page. Null on the last one."
    nextCursor: String
    "Everything that waits, on all pages."
    totalCount: Int!
  }

  type ClimbVideoPostingStop {
    climber: ClimbVideoClimber!
    stoppedAt: String!
  }

  enum ClimbVideoReportOutcome {
    TAKEN_DOWN
    LEFT_UP
    "The video was gone before anybody decided: its climber or the wall's owner took it away."
    GONE
  }

  "What a climb_video_* notification is about. The climb is in the notification itself."
  type ClimbVideoNotice {
    "Find the video with climbVideos on the climb of the notification. It can be gone by now."
    videoId: ID!
    "For the climber who posted. As it was then, so ask for the video to see how it is now."
    removedReason: ClimbVideoRemovedReason
    "For somebody who reported it."
    reportOutcome: ClimbVideoReportOutcome
  }

  # Here and not with the others, because the app has no words for them until #9077.
  # Its test wants words for every type in the main list, so move them there with that.
  extend enum NotificationType {
    "To the climber: hidden for now, while we check a report."
    climb_video_hidden
    "To the climber: taken down, with the reason. Also when the wall's owner did it."
    climb_video_taken_down
    "To the climber: we looked again, and it stays down."
    climb_video_stays_down
    "To the climber: we looked, and it is up again."
    climb_video_restored
    "To everyone who reported it: what came of it."
    climb_video_report_resolved
  }

  extend type Notification {
    climbVideoNotice: ClimbVideoNotice
  }

  extend type GroupedNotification {
    climbVideoNotice: ClimbVideoNotice
  }

  extend type Query {
    "For admins. The longest waiting first, 20 at a time, at most 50."
    climbVideoReports(limit: Int, cursor: String): ClimbVideoReviewPage!
    "For admins. Climbers who were stopped posting, the latest first. 50 at a time, at most 100."
    climbVideoPostingStops(limit: Int, offset: Int): [ClimbVideoPostingStop!]!
  }

  extend type Mutation {
    """
    Report a video. It leaves the reporter's sight at once. Reporting it again
    changes nothing and is true as well. CLIMB_VIDEO_UNAVAILABLE for one they can't
    see, CLIMB_VIDEO_OWN for their own. A note has at most 500 characters, and at
    least 10 for OTHER.
    """
    reportClimbVideo(id: ID!, reason: ClimbVideoReportReason!, note: String): Boolean!
    """
    For admins. Answers every report and the appeal that wait for this video.
    CLIMB_VIDEO_REVIEW_CHANGED when something came in since the revision, or when
    another admin was first: load the queue again. reason is what the climber is
    told, for TAKE_DOWN. Without it that is the gravest of the reports.
    """
    resolveClimbVideoReports(
      id: ID!
      decision: ClimbVideoDecision!
      revision: Int!
      reason: ClimbVideoReportReason
    ): Boolean!
    "For admins. Stop a climber posting videos, or allow it again. Videos that are up stay up."
    setClimbVideoPosting(userId: ID!, allowed: Boolean!): Boolean!
    """
    Ask us to look again at your video that is taken down. Works once. Asking again
    while we haven't answered changes nothing. CLIMB_VIDEO_APPEAL_CLOSED otherwise.
    The note is optional, at most 500 characters.
    """
    appealClimbVideo(id: ID!, note: String): Boolean!
    "Take somebody's video off your Spraywall for good. Also true when it is off already."
    removeClimbVideoFromWall(id: ID!): Boolean!
  }
`;
