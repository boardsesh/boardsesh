// The allow-list of the spray-wall visibility sweep (spray-visibility-sweep.test.ts).

/**
 * Fields that are swept but cannot show the owner a sentinel, each with the
 * reason. Adding a row is a claim about this field — check it before you write
 * one, because the NEGATIVE half of the sweep still runs against every row here.
 *
 * Two different claims live in this one list, and the reason text says which.
 * Most rows are genuinely inapplicable: the field answers with counts, ids the
 * caller already sent, or rows that are not climbs. But some are **seed gaps** —
 * `recentBetaLinks`, `gymKiosk(s)`, the board-presence rows and `eventsReplay`
 * all read state this sweep does not create (an enriched beta link, a kiosk, a
 * live queue event, Redis). Their negative half still runs and still has to pass;
 * what is unproven is the owner half, so seeding what they read is an
 * improvement, not a rule change.
 */
export const NOT_APPLICABLE: Record<string, string> = {
  'Query.hostedBetaVideos':
    'owner-only clip metadata contains no wall or climb fields. hosted-beta.test.ts exercises the owner and revoked wall access with the pilot enabled',
  'Query.climbVideos':
    'answers testers only, and the sweep has neither a tester nor a video. climb-video-viewers.test.ts runs every viewer of a private wall through it',
  'Query.userVideos':
    'the same as climbVideos. The climb name is the only thing it says about a wall, and climb-video-reads.test.ts checks that it goes with the access to the wall',
  'Query.climbVideoFeed':
    'the same as climbVideos. climb-video-feed.test.ts asks for the feed of a private wall as somebody it is shared with, a stranger and signed out',
  'Query.climbVideoCounts':
    'the same as climbVideos. climb-video-climb-counts.test.ts counts on a private wall for a member, a stranger and signed out',
  // --- public-by-design readers ----------------------------------------------
  'Query.integrationSessionPreview':
    'the Strava card and its activity text are posted publicly, so they name only climbs a signed-out reader could open; a private-wall climb is counted, never named, even to its owner (publicHardestClimb, selectNotableAscent)',

  // --- readers scoped to another board type entirely ---------------------------
  'Query.boardShareLink':
    'home boards only: a spray wall has no share link (it keeps its own ?wall= link), so the owner gets null too, and a non-owner is refused before the board type is read',
  'Query.checkMoonBoardClimbDuplicates':
    "hardcoded to board_type = 'moonboard', so a spray climb is not a row it can return",
  'Query.boardLayers':
    'after applying the board visibility gate, returns null for boards without independent simultaneous-climb layers; spray does not support layers, so no seeded wall can produce a snapshot',

  'Query.cncLayout':
    'static CNC catalogue panel geometry, never climb metadata; resolveCncConfig rejects spray before calling the generator (cnc-packs/queries.test.ts pins preview and authenticated hole requests)',

  // --- similar climbs: never materialised for a wall --------------------------
  'Query.similarClimbs':
    'a non-admin (the sweep owner included) reads board_climb_neighbors, which the nightly job never computes for spray layouts, so a wall answers []; only an admin reaches the live query, and it keeps the sprayLayoutIsReadable gate (docs/data/similar-climbs.md)',
  // --- hold heatmap: admin-only live aggregate --------------------------------
  'Query.holdHeatmap':
    'an admin-only live aggregate behind requireAdmin, so the sweep owner (not an admin) is refused; a non-admin gets the heatmap from the wall mirrored on the phone, and an admin still passes the sprayLayoutIsReadableWithCapability gate',

  // --- stats and grades: numbers keyed on a uuid the caller already holds -----
  'Query.angles': 'the static angle catalogue for a board type; the layout id is not read',
  'Query.climbUpdateReceipt':
    'the setter’s original draft state and timestamps for a specific edit UUID, with the input climb UUID echoed. climb-update-receipt.test.ts checks live wall access and ownership.',
  'Query.climbStatsHistory': 'ascent/quality/grade numbers per angle, never a name or a frame',
  'Query.climbStatsForAngles': 'counts and grades per angle, never a name or a frame',
  'Query.climbStatsForClimbs': 'counts and grades per uuid, echoing only the uuids the caller sent',
  'Query.boardPresenceClimbGrades':
    'public catalog grade values and requested UUID echoes only, never climb names, frames or wall metadata; the explicit private-spray grade-batch test below proves the owner receives grades and anonymous/stranger readers are refused',
  'Query.boardseshGrade': 'the Boardsesh grade model writes no spray rows, so there is nothing to answer with',
  'Query.boardseshGradesForAngles': 'same: no spray rows in board_climb_grades',
  'Query.climbCommunityStatus': 'a hidden/classic flag and vote counts for the uuid the caller sent',
  'Query.bulkClimbCommunityStatus': 'same, one row per uuid the caller sent — including uuids that do not exist',
  'Query.climbClassicStatus': 'a classic flag for the uuid the caller sent',
  'Query.voteSummary': 'vote counts for an entity id the caller sent',
  'Query.setterStats': 'a setter name and a climb COUNT for the board config; no climb is named',
  'Query.syncClimbGrades': 'the offline grade pull; no spray rows exist in board_climb_grades to pull',
  'Query.climbRevisions': 'retired with climb revision history: it always answers [] and reads no row',

  // --- user-shaped reads: aggregates and follow graphs ------------------------
  'Query.getMyClimbOpinion':
    "only echoes the supplied board, UUID and angle plus the caller's own votes and times. Owner isolation is covered by tick-opinions.test.ts",
  'Query.favorites': 'answers which of the uuids the CALLER sent they have favourited; nothing else',
  'Query.userTickCountsByBoard': "one count per board type, and the count is the climber's own",
  'Query.userClimbPercentile': 'a percentile over one climber; no climb is named',
  'Query.userLoggedSetters':
    "setter usernames and tick counts over the climber's own logbook, never a climb name, frames or layout, and the seeded climb carries no sentinel setter; it filters with the userAscentsFeed builders, and tick-queries.test.ts pins the private-spray-wall, private-climb and private-tick cases for the owner, a stranger and an anonymous reader",
  'Query.userAscentCaptionMatches': "matches a caption against the climber's own ascents, and the sweep sends none",
  'Query.followers': 'the follow graph, users only',
  'Query.following': 'the follow graph, users only',
  'Query.isFollowing': 'one boolean about two users',
  'Query.privacyRelationship': 'follow-request and account-privacy flags for a supplied user id; no climb metadata',
  'Query.contentAudience': 'audience and edit-permission flags for a supplied entity id; no climb metadata',
  'Query.publicProfile': 'profile fields; the climb lists are their own resolvers, swept separately',
  'Query.setterProfile': "a setter's name and totals; `setterClimbs` is the reader that names climbs",
  'Query.notificationActors': 'the users behind a notification',

  // --- playlist METADATA, as opposed to playlist CLIMBS -----------------------
  // `coverClimbs` on Playlist and DiscoverablePlaylist does name climbs (frames).
  // Query.playlist and Query.userPlaylists reach it within the depth-2 selection,
  // so they are swept like any climb reader. The rows below return no seeded
  // playlist, or wrap it a level deeper than depth 2; their cover is the same
  // field resolver, pinned by those two rows and by playlist-cover-climbs.test.ts.
  'Query.allUserPlaylists': 'playlist rows behind a result wrapper, so coverClimbs is past the depth-2 selection',
  'Query.myPinnedPlaylists': 'playlist rows, and the seed pins none',
  'Query.discoverPlaylists':
    'playlist rows behind a result wrapper, and the owner gets none for the seeded layout-scoped call',
  'Query.userPublicPlaylists':
    'the same rows as discoverPlaylists, narrowed to one creator, behind the same wrapper (coverClimbs past depth 2)',
  'Query.playlistCreators': 'the users who made playlists on a board config',
  'Query.searchPlaylists':
    'the same rows as discoverPlaylists, behind the same wrapper; the sweep sends an empty query, which validation refuses',
  'Query.playlistScopeCounts':
    'counts of public playlists per board type and layout, never a climb; otherLayouts leaves spray out so it cannot list walls',
  'Query.playlistsForClimb': 'playlist ids for the climb uuid the caller sent',
  'Query.playlistsForClimbs': 'playlist ids per uuid the caller sent',
  'Query.smartPlaylist':
    'the seeded tick is a send with no quality rating, so no smart list selects it; the visibility of its refs is pinned by spray-wall-api.test.ts',
  'Query.weekOnBoard':
    'spray walls have no trending or new list: the board resolver refuses a spray board, and week-on-board-trending.test.ts pins the empty answer on one with rising climbs',
  'Query.profileBenchmarks':
    "spray walls are left out by board type (`ne(board_type, 'spray')` on the sends, and the spray list is always empty) and a spray wall never has an official mark, so the owner gets no setup and no example climb; profile-benchmarks.test.ts pins the spray scope and setup",
  'Query.mySmartPlaylistCounts':
    'list types and counts, never a climb; a spray wall is no recommendation target, so its boardUuid gives no recommendation counts at all; board-level-lists.test.ts pins that, and that no board the caller cannot open is counted or replaced by another',
  'Query.myBoardLevel': "the caller's own grade range on a board type and layout; no climb or wall metadata",
  'Query.newBenchmarksForMe':
    "spray walls are left out by board type (`ne(board_type, 'spray')` on the caller's boards) and a spray wall never has an official mark, so the owner gets []; new-benchmarks-for-me.test.ts pins which marks reach a shelf",
  'Query.playlistSetters':
    "setter usernames and climb counts over a playlist's (or logbook smart list's) visible climbs, never a climb name, frames or layout, and the seeded climb carries no sentinel setter; it reads the playlistClimbs / smartPlaylist view sources, whose spray rule playlist-climbs-view.test.ts and smart-playlists-view.test.ts pin, and playlist-setters.test.ts pins its access and draft cases",

  // --- materialised feeds: a private wall is never fanned out -----------------
  // `saveClimb` and `saveTick` announce only for a PUBLIC wall, so `feed_items`
  // has nothing for a private one to leak. The retraction path — a wall that
  // goes private or is deleted AFTER the fan-out — is what matters here, and
  // spray-wall-api.test.ts drives it directly.
  'Query.activityFeed':
    'reads materialised feed_items, and the sweep fans nothing out to the owner (an actor is never a recipient of their own event). A comment on a proposal used to fan out for a private wall and for drafts; since #6032 the write skips both, and the read gates carry the pre-fix rows: spray-wall-api.test.ts for a wall that went private, and the hard-deleted block at the end of this file, which seeds a pre-fix row by hand',

  // --- session readers --------------------------------------------------------
  'Query.session': 'live room state held in Redis, not a climb read; membership-gated',
  'Query.eventsReplay': 'the event buffer requires Redis, which the sweep does not run',
  'Query.sessionInvitePreview':
    'Always anonymous, even for the owner. session-invite-preview.test.ts covers private spray walls.',
  'Query.sessionStatus': 'one enum: whether the session is active',
  'Query.followedLiveSessions':
    'lists only LIVE sessions (a live connection, or a Redis session key), and the sweep opens neither; the spray gates (followed/selected wall, board name, current climb) are pinned by the spray-wall block in live-sessions.test.ts',
  'Query.boardLiveSessions':
    'same: lists only live sessions, and the sweep opens no connection; the board gate mirrors boardHistory (assertSprayBoardIsReadable)',

  // --- board presence: Redis queue state, not board_climbs --------------------
  'Query.boardClimbRecentSenders': 'same: live queue events only',
  'Query.boardConnection': 'who holds the board connection right now; Redis state',
  'Query.boardQueuePreview': 'the live queue preview; Redis state',
  'Query.boardLeaderboard': 'senders and counts for the board uuid the caller sent; no climb is named',
  'Query.boardDiscovery':
    'anonymous marketing discovery never includes private walls, even for their owner; the explicit public/private/unlisted/hidden transition test below proves its positive and negative paths',
  'Query.publicClimbRelatedContent':
    'catalogue-only marketing recommendations and stored beta: the service rejects every spray board before reading its target, even for owners or public walls; public-climb-related-content.test.ts pins that early return, the explicit all-viewer test below pins the GraphQL response, and public-climb-related-content.integration.test.ts proves positive catalogue hydration',

  // --- serial-number lookups --------------------------------------------------
  // A spray wall is LED-less by construction (`has_leds` is forced false and is
  // not in the input schema at all), so it never gets a serial number and there
  // is nothing for these to look one up by.
  'Query.boardsBySerialNumbers': 'a spray wall has no serial number, so it can never be a row in this answer',
  'Query.myBoardSerialConfigs': 'same: there is no serial to configure',

  // --- gym surfaces -----------------------------------------------------------
  'Query.gym': 'the gym row. A gym is public by design; the wall it holds is reached through gymBoards, which IS swept',
  'Query.gymBySlug': 'the same gym row by slug',
  'Query.gymMembers': 'the gym roster',
  'Query.strayBoardsForGym': 'boards NEAR a gym and not linked to it; the seeded wall is linked',
  'Query.existingWallCandidates':
    'refuses boardType spray at validation, so it never reads a spray wall; it answers with board rows, never a climb',
  'Query.gymKiosk': 'kiosk configuration, and the seed creates none',
  'Query.gymKiosks': 'kiosk configuration, and the seed creates none',
  'Query.gymGradeCollectionOptions':
    'staff LED playlist picker. selectorBoard rejects spray before the playlist lookup, and the response contains only collection UUIDs and names. gym-grade-comparison.test.ts proves the owner can find a compatible private Kilter collection.',
  'Query.gymComps':
    "comp summaries: name, board name, start time, status and category count, never a climb, and the seed creates no comp. A comp's climbs come only from compSetup (staff) and comp (lit rungs only), which take a comp uuid; comps-setup-access.test.ts pins both.",
  'Query.boardComp':
    "a comp's live snapshot. It names a climb only through the comp's lit rungs (the public Comp from public-view.ts), the seed creates no comp, and the gym-comps flag is off here. The board gate is comp()'s canAccessResourceWithoutLink reading; comps-live-snapshot.test.ts pins a private board answering null and pending climbs staying out.",
  'Query.boardUpcomingComp':
    "the board's next comp: name, start time, status and category count, never a climb; same gate as boardComp",
  'Subscription.boardComp':
    "same as Query.boardComp; with the gym-comps flag off every viewer's stream sends null and closes, so the owner half cannot be told apart",
  'Query.gymPicks':
    'gym picks. setGymPicks ties a list only to a board selectableGymBoard accepts, which rejects spray, so a wall never carries a pick; the answer is board and playlist rows, never a climb. gym-picks.test.ts pins the read rules.',
  'Query.gymToday':
    'counts and climbers, never a climb or a wall. gym-today.test.ts pins that a private or unlisted board at the gym adds nothing.',
  'Query.gymPickOptions':
    'staff picker for gym picks. selectableGymBoard rejects spray before the playlist lookup, and it lists only lists public to a signed-out climber, never a climb.',
  'Query.gymNotice':
    "a gym's own short text and its dates. It reads no board, wall or climb row, and the seed posts no notice. gym-notices.test.ts pins who may read it.",
  'Query.gymBeacons':
    "a gym's own Bluetooth devices, for its staff. A device's board is read through gymBoardListingConditions with no viewer, so a private or unlisted wall comes back as no board. gym-beacons.test.ts pins it.",
  'Query.gymGuestWifi':
    "the name of a gym's guest Wi-Fi network. It reads no board, wall or climb row, and the seed saves none. gym-guest-wifi.test.ts pins who may read it.",
  'Query.holdOutlines': 'community-admin only, and it reads the hold catalogue rather than climbs',

  // --- moderation queue -------------------------------------------------------
  // Two independent reasons, either of which would be enough on its own.
  // `requireAdmin(ctx, 'spray')` is the first statement in the resolver, so the
  // sweep's OWNER — who is not an admin — is rejected before a single row is
  // read. That is what makes the owner half vacuous here rather than meaningful:
  // it sees nothing because nobody but an admin ever does, not because a gate
  // held. And the rows are report records — id, wall uuid, layout id, reason,
  // hidden, createdAt — so there is no climb name or frame in the answer to
  // leak. The admin path is deliberately all-seeing and is pinned instead by
  // spray-wall-moderation.test.ts, which asserts the non-admin rejection.
  'Query.sprayWallReports':
    'admin-only — requireAdmin runs before any read, so the non-admin owner is rejected — and it answers with report rows (wall uuid, layout id, reason), never a climb name or frames',
  'Query.adminBoard':
    'global-admin-only stored board metadata; requireAdmin rejects the non-admin owner before any read. The admin registry deliberately includes private boards, but returns no climbs, photographs, frames or activity. admin-boards.test.ts pins global-admin access, raw metadata and owner-only credentials',

  // --- beta links -------------------------------------------------------------
  // The seeded link is not an Instagram or TikTok URL, because those enrich
  // through a live outbound fetch that CI cannot answer; the unknown-platform
  // path serves only an already-cached thumbnail, so the row is dropped before
  // it is returned. The gates themselves are pinned by spray-wall-api.test.ts.
  'Query.recentBetaLinks': 'same — and the home slider reads only enriched rows',
  'Query.userBetaLinks': 'same',

  // --- subscriptions the sweep cannot separate --------------------------------
  // A subscription is "exercised" when the owner's stream stays open and both
  // other viewers' close. Controller events depend on state the sweep does not
  // create; session, queue and comment subscriptions are swept at subscribe time.
  'Subscription.controllerEvents': 'controller events for a session; the sweep publishes none',
};
