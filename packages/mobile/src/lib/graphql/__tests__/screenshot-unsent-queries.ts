/**
 * Queries no screen in the capture flows (`packages/mobile/.maestro`) sends, so
 * the pinned fixture set does not need to answer them.
 *
 * The drift test (`screenshot-fixture-drift.test.ts`) requires every query the
 * app can send to be recorded, to have a replay default, or to be listed here.
 * A new query fails that test until its author picks one, which is the point:
 * a query added to a captured screen otherwise breaks every replay capture and
 * nobody finds out until a simulator runs days later.
 *
 * Before adding a name, check that no captured screen mounts the hook that
 * sends it. A query behind a tap the flows never make, a sheet they never
 * open, or the play view's deferred sections belongs here. A query a captured
 * screen sends on mount does not: record it, or give it a replay default.
 *
 * The starting list is every query that was neither recorded nor missed by the
 * last full replay captures (Android run 37258958437, iOS run 37200023911).
 * Kept sorted; the drift test fails on an entry that became recorded or that
 * the app stopped sending.
 */
export const QUERIES_NO_CAPTURE_SENDS: readonly string[] = [
  // Only the explicit /bug-reports/[id] destination; capture flows never open a support conversation.
  'AppBugReport',
  'AppBugReportMessages',
  'AppWorkout', // Only explicit /w launch links; capture flows never open a partner workout.
  'BetaLinkPreview',
  // Reports about links: only the admins' queue asks, and a tap on the notice about a link that came off.
  'BetaLinkReports',
  'BetaLinkTakenOffReason',
  // Who a climber blocks: only somebody else's profile and Settings › Privacy ask, and no capture flow opens them.
  'BlockedUsers',
  'BoardClimbRecentSenders',
  'BoardHistory',
  'BoardHistoryPage',
  // Pinned wall feeds contain no Aurora imports; the grade hook stays disabled.
  // screenshot-fixture-drift.test.ts guards that evidence before allowing this exemption.
  'BoardPresenceClimbGrades',
  // The owner's invite link: only the Share sheet of a Followers or Invite-only board asks.
  'BoardShareLink',
  'BoardShareLinkEligibility', // Signed-in invite eligibility; no screenshot flow opens one.
  'BoardseshGrade',
  'BoardseshGradesForAngles',
  'BrowseProposals',
  'CanManageGymBeacons', // A gym's Bluetooth devices (gym-beacons flag, off in every capture).
  'ClimbLaterClearPreview', // Behind Clear list and Remove sent climbs, two taps into Climb later.
  'ClimbStatsHistory',
  // Only a timed-out online climb edit checks its receipt. Capture flows never submit an edit.
  'ClimbUpdateReceipt',
  // Videos on climbs: only for who may watch them, and the replay default for ClimbVideoAccess says no.
  // The reports are for admins.
  'ClimbVideo',
  'ClimbVideoBoards',
  'ClimbVideoBoardsForLog',
  'ClimbVideoCounts',
  'ClimbVideoFeed',
  'ClimbVideoNotificationSettings',
  'ClimbVideoPlayback',
  'ClimbVideoPlaybacks',
  'ClimbVideoPostingStops',
  'ClimbVideoReports',
  'ClimbVideos',
  // Reports about climbers: only the admins' queue asks.
  'ClimberReports',
  // Reports about comments: only the admins' queue asks.
  'CommentReports',
  'ConfirmSprayWallVisibility',
  'ContentAudience',
  // Climbers they follow with new videos (Home), only for who may watch videos.
  'CrewVideoRings',
  // Discover's shelves with their cover climbs (#8476): only the Discover hub sends them, and its
  // reads wait for its first focus. No capture flow focuses Discover: store shots are view
  // stories (the Discover shot draws fixture covers), and the smoke flow never opens Discover.
  'DiscoverMixesWithCovers',
  'DiscoverPlaylistsWithCover',
  // The add-a-board wizard's gym steps (#8151): behind add-board-wizard, which capture flows don't open.
  'ExistingWallCandidates',
  // The add-a-board wizard's Add your gym step (/boards/add/new-gym): no capture flow adds a gym.
  'FindSimilarGyms',
  'GetActivityFeed',
  'GetAngles',
  'GetBetaLinks',
  'GetBoardBySlug',
  // Gym comps: every comp read is behind the gym-comps flag, off in every capture.
  'GetBoardComp',
  // Report a problem: only the report review sheet asks, behind a report notification or a menu row.
  'GetBoardReports',
  'GetBoardUpcomingComp', // Gym comps (gym-comps flag, off in every capture).
  'GetBoardsBySerialNumbers',
  'GetClimbLogs',
  // Only a server from before likes and replies on climb logs is asked with this one.
  'GetClimbLogsWithoutSocial',
  'GetClimbLostHolds',
  'GetClimbProposals',
  'GetComments',
  'GetCompSetup', // Gym comps (gym-comps flag, off in every capture).
  // Screenshot mode skips the consent gate, so the region is never asked.
  'GetConsentRegion',
  'GetDeleteAccountInfo',
  'GetFollowers',
  'GetFollowing',
  // Friends' boards and Whose board?: only the board picker and the add-a-board wizard ask.
  'GetFriendsBoards',
  'GetGroupedNotifications',
  // The gym page: only a pasted gym link asks by slug, and no capture flow opens the page.
  'GetGymBySlug',
  'GetGymComps', // Gym comps (gym-comps flag, off in every capture).
  'GetGymDeleteState', // Only the gym-edit screen asks, and no capture flow opens it.
  'GetGymMembers',
  'GetGymPendingClaim',
  'GetIntegrationSessionPreview', // The Strava card preview sheet is never opened in capture flows.
  // The library list with chips (#8387): only /discover/all sends it, reached from Discover or the
  // My playlists "See all"; no capture flow opens either (store shots are view stories, the
  // smoke flow never opens Discover).
  'GetLibraryPlaylists',
  // Discover's quick grid, saved and own lists with their cover climbs (#8476): only the Discover
  // hub sends them, after its first focus, and no capture flow focuses Discover (see above).
  'GetLibraryPlaylistsWithCover',
  // "Bring your logbook": the Home card and the replay ask only with the
  // logbook-import-onboarding flag on, and it is off in every capture.
  'GetLogbookArrival',
  'GetLogbookImportOffer',
  'GetLogbookImportOfferBeforeFirstBoard',
  'GetLogbookImports',
  // ConsentGate skips account privacy synchronization in screenshot mode.
  'GetMyAnalyticsConsent',
  'GetMyBoardSerialConfigs',
  'GetMyCompEntries', // Gym comps (gym-comps flag, off in every capture).
  'GetMyConnectedApps', // Only Settings › Connected apps; no capture flow opens it.
  // Only the Points shelf on your own Profile and /contributions; no capture flow shows either.
  'GetMyContributionHistory',
  'GetMyContributionStanding',
  'GetMyGyms',
  'GetMyRoles',
  'GetMySprayWallLifecycle',
  'GetMySprayWalls',
  'GetNotificationActors',
  'GetNotifications',
  // Only a real BLE scan sends observed identities; capture flows do not scan.
  'GetObservedBoardSerialMatches',
  // The picker's In range slot; a capture's scan goes through the screenshot transport and hears nothing.
  'GetObservedBoardSerialMatchesWithRequestCards',
  'GetOwnPlaylistsWithCover', // Discover's quick grid; see GetLibraryPlaylistsWithCover.
  'GetPlaylist',
  'GetPlaylistClimbs',
  // A playlist's or smart list's setter picker (#6651): only a tap inside its filter sheet asks.
  // Discover's empty-state ladder (#8387). Discover's reads wait for its first focus, and no
  // capture flow focuses it: store shots are view stories, the smoke flow never opens Discover.
  'GetPlaylistScopeCounts',
  'GetPlaylistSetters',
  'GetPlaylistsForClimb',
  'GetPlaylistsForClimbs',
  'GetPopularBoardConfigs',
  // The one-scroll Profile (#8682), behind profile-summary, off by default; captures shoot the tabs.
  // Its Benchmarks card and detail screen ask for benchmark completion on the same page.
  'GetProfileBenchmarks',
  'GetProfileSummary',
  'GetPublicComp', // Gym comps (gym-comps flag, off in every capture).
  // Home's Fresh beta shelf (#6289), off by default; captures shoot the default Home.
  'GetRecentBetaLinks',
  // Strava session actions are gated off in native screenshot captures.
  // Recorded sessions retain GetSessionDetail and have no native share host.
  'GetSessionDetailWithArtwork',
  'GetSessionHealthExport',
  'GetSessionIntegrationExport',
  // Captures join recorded live sessions. Only a null GetSession asks for the invite.
  'GetSessionInvitePreview',
  // Only the review of imported videos asks, and no capture flow opens it.
  'GetSessionLogNames',
  // F3 resync (#6666): only in now-slot mode. Screenshot mode runs no PostHog and pins no env value for queue-now-slot.
  'GetSessionQueueStateNowSlot',
  // Discover's setter row photos (#8475): only the Discover hub sends it, and no capture flow
  // focuses Discover (see DiscoverPlaylistsWithCover).
  'GetSetterAvatars',
  // Spray-only detail; the recorded capture flows use catalogue boards.
  'GetSprayClimb',
  'GetSprayWallDraftRenderData',
  'GetSprayWallForLink',
  // Only saving hold removals asks; capture flows never save changes to a live wall.
  'GetSprayWallHoldUsageSummary',
  'GetSprayWallLedSetup',
  'GetSprayWallReports',
  // Recorded picker/summary boards are catalogue boards. Feed spray thumbnails use the climb renderer.
  'GetSprayWallThumbnail',
  'GetSprayWallTrainingConsent',
  'GetSprayWallWithVersions',
  // The session summary's Strava offer asks only while it is about to show, and screenshot mode never offers it.
  'GetStravaSlots',
  'GetUserAscentCaptionMatches',
  // The Logbook's session grouping sends these only with the logbook-sessions flag on; captures run with it off.
  'GetUserAscentsFeedWithSessions',
  'GetUserClimbs',
  'GetUserDataExport',
  'GetUserDataExportDownload',
  'GetUserGroupedAscentsFeedWithSessions',
  // The Logbook setter picker; no capture flow opens it.
  'GetUserLoggedSetters',
  // Scoped offline registration only; mobile library/picker use GetAllUserPlaylists.
  'GetUserPlaylists',
  // Only when choosing a climb for a video. Capture flows never import or reassign clips.
  'GetVideoBoards',
  // The full-screen gym map's place card (/gym-map); no capture flow opens it.
  'GymBeacons', // A gym's Bluetooth devices (gym-beacons flag, off in every capture).
  'GymBoardSetups',
  // The admins' queue of reported gym notices, and the gym page with its composer; no capture flow opens either.
  'GymNoticeReports',
  'GymPageNotice',
  // The staff picks editor (/gyms/picks) and its add sheet; no capture flow signs in as gym staff.
  'GymPickOptions',
  'GymPicksForEditor',
  'HoldHeatmap',
  'HoldOutlines',
  'IncomingFollowRequests',
  'LogVideoCounts', // Asked when somebody taps Delete on a log, which no capture flow does.
  // Captures use a dev client: expo-updates is disabled, so no rollout lookup runs.
  'MobileReleaseStatus',
  'MyAppBugReports', // Only the user drawer's /bug-reports destination; no capture flow opens it.
  'OwnClimbVideo', // A posted attempt on this phone that a list doesn't have. Captures have none.
  'PrivacyRelationship',
  'ProfilePrivacy',
  'ProposalReportReleaseContexts', // Only expanded report reasons for scoped admins.
  'QaPreviews',
  // Only a follow/board request push opens the inbox with request=UUID; captures never tap pushes.
  'RequestNotification',
  // Only explicit partner history links open this route; captures never visit it.
  'ResolvePartnerSessionHistory',
  'ResourceAccessRequests',
  'ResourcePrivacy',
  'SavedClimbDocuments',
  'SearchBoards',
  'SearchClimbsCount',
  'SearchGyms',
  // The gym map's list and name suggestions; no capture flow opens the gym map.
  'SearchGymsFinder',
  // Town suggestions under a gym search field (/gyms, the add-a-board gym step): only sent
  // once 3+ characters are typed there, and no capture flow types into a gym search.
  'SearchPlaces',
  // Discover's playlist search (#8387): only the header's search glyph opens it.
  'SearchPlaylists',
  'SearchUsers',
  'SimilarClimbs',
  'SprayDetection',
  'SprayWallImportProgress',
  'SyncClimbGrades',
  'SyncClimbGradesSnapshotSupplement',
  'SyncClimbStats',
  'SyncClimbStatsSnapshotSupplement',
  'SyncClimbs',
  'SyncClimbsSnapshotSupplement',
  'SyncSprayWalls',
  // Capture flows never open the nested board picker in the logbook edit sheet.
  'TickBoardOptions',
  'UserVideos', // Videos on climbs, only for who may watch them.
  'VideoWatchHistory', // What they watched (Settings › Videos), only for who may watch videos.
];

/**
 * Operations the app stopped sending that the pinned set still holds. Delete
 * each entry with the first set recorded without it and any batch replay row.
 *
 * `Favorites`: the climb rows read the Climb later list since #6002.
 * `GetUserTicks`: the old owner logbook is evidence for GetProfileCharts replay.
 */
export const RETIRED_OPERATIONS: readonly string[] = ['Favorites', 'GetUserTicks'];

/** Aurora wall feed entries trigger the otherwise unsent grade query. */
export const containsAuroraDisplay = (input: unknown): boolean => {
  if (Array.isArray(input)) {
    return input.some(containsAuroraDisplay);
  }
  if (!input || typeof input !== 'object') {
    return false;
  }
  const record = input as Record<string, unknown>;
  return record.source === 'aurora' || Object.values(record).some(containsAuroraDisplay);
};
