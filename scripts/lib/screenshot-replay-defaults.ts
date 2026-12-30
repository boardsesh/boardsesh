/**
 * What replay answers for a query the pinned recording does not have, as data.
 * `replayDefaultResponse` in screenshot-fixtures.ts reads it; pure, like that
 * file, because the mobile drift test imports it.
 */

/** One operation replay may answer without a recording, and why that is honest. */
export type ReplayDefaultResponse = {
  /** The whole response body, `data` envelope included, as a fixture stores it. */
  response: unknown;
  /** Why this answer is true of the recording account whatever was recorded. */
  reason: string;
};

/**
 * Fixed replies for queries missing from the recording. These avoid a new
 * production capture for answers independent of the recorded data.
 * See docs/qa/mobile-screenshot-fixtures.md for the recording rules.
 *
 * Only add a query when BOTH of these hold:
 *  - the answer is the same for the recording account on every screen (a
 *    capability flag, an empty inbox) — never a list or a count a screenshot
 *    shows;
 *  - the app already renders correctly on that answer.
 *
 * The moment a fixture for the operation is recorded, the default stops
 * applying and the ordinary keyed lookup takes over, changed variables
 * included. The drift test (`screenshot-fixture-drift.test.ts`) fails on an
 * entry the app no longer sends, on one that is also recorded, and on a body
 * that does not answer the current document.
 */
export const REPLAY_DEFAULT_RESPONSES: Readonly<Record<string, ReplayDefaultResponse>> = {
  GetMyClimbOpinion: {
    response: { data: { getMyClimbOpinion: null } },
    reason: 'the captured tick form predates personal opinion prefills',
  },
  SyncClimbOpinions: {
    response: {
      data: {
        climbOpinionReadsEnabled: false,
        syncClimbOpinions: {
          documents: [],
          cursor: { updatedAt: '1970-01-01T00:00:00.000Z', syncSeq: '0' },
          hasMore: false,
        },
      },
    },
    reason: 'the recorded account predates opinion sync and has no opinion checkpoint',
  },
  QueueCapabilitiesProbe: {
    response: {
      data: { queueState: { fields: [] }, currentClimbChanged: { fields: [] } },
    },
    reason: 'recorded queue sessions retain legacy documents without additive server capabilities',
  },
  PrivacySettings: {
    response: {
      data: {
        privacySettings: {
          isPrivate: false,
          privacyRevision: 0,
          defaultSessionAudience: 'public',
          anonymousOnForeignBoards: false,
          enabled: false,
        },
      },
    },
    reason: 'privacy rollout is disabled for the existing screenshot capture account',
  },
  ProfileAdminFlag: {
    response: { data: { profile: null } },
    reason: 'the screenshots account is not an admin',
  },
  ClimbVideoAccess: {
    response: {
      data: {
        climbVideoAccess: {
          canPost: false,
          canWatch: false,
          commentsOpen: false,
          postingStopped: false,
          rulesAccepted: false,
          rulesVersion: 0,
        },
      },
    },
    reason: 'the recorded screens predate videos on climbs, which only show to an account that may watch them',
  },
  // Historical sessions predate server workouts. Crew headline batches now
  // have genuine recordings in the pinned overlay and require exact coverage.
  GetSessionWorkouts: {
    response: { data: { sessionWorkouts: [] } },
    reason: 'no recorded session followed a workout stored on the server',
  },
  GetPartnerAppsEnabled: {
    response: { data: { partnerAppsEnabled: false } },
    reason: 'partner apps are off in production, where the set is recorded',
  },
  GetUserPublicPlaylists: {
    response: { data: { userPublicPlaylists: { playlists: [], totalCount: 0, hasMore: false } } },
    reason: 'the profile Playlists shelf is newer than the recorded set and hides when empty',
  },
  GetGymPicks: {
    response: { data: { gymPicks: [] } },
    reason: 'the recorded gyms predate staff picks and Climbs hides the New here? shelf when empty',
  },
  GetGym: {
    response: { data: { gym: null } },
    reason:
      'Home asks which kind of gym the board is at; the recorded set predates its gym section, hidden without one',
  },
  GetGymPicksForHome: {
    response: { data: { gymPicks: [] } },
    reason: 'the recorded gyms predate staff picks and the gym section on Home hides the shelf when empty',
  },
  GymNotice: {
    response: { data: { gymNotice: null } },
    reason: 'the recorded gyms predate notices from their staff, and Home hides the card without one',
  },
  GetGymToday: {
    response: { data: { gymToday: { climberCount: 0, sendCount: 0, windowHours: 24, climbers: [] } } },
    reason: 'the captures hold no gym counts of one day, and Home hides the row when nobody climbed',
  },
  LogExtras: {
    response: { data: { logExtras: [] } },
    reason:
      'the likes, comments and videos of a Logbook row are newer than the recorded set, and a row hides them without',
  },
  GetNewBenchmarksForMe: {
    response: { data: { newBenchmarksForMe: [] } },
    reason: 'the shelf changes nightly with the benchmark ledger; the store shots show Home without it',
  },
  GetWeekOnBoard: {
    response: {
      data: {
        weekOnBoard: {
          level: null,
          trending: { step: null, grades: null, totalCount: 0, climbs: [] },
          new: { step: null, grades: null, totalCount: 0, climbs: [] },
        },
      },
    },
    reason: 'the lists change daily and are newer than the recorded set; Home draws no section for two empty ones',
  },
  GetMySmartPlaylistCountsForBoard: {
    response: { data: { mySmartPlaylistCounts: [] } },
    reason: "counts for the board on Home's card are newer than the recorded set; Home's lists show no count without",
  },
  GetMyDraftClimbCount: {
    response: { data: { myDraftClimbCount: 0 } },
    reason: 'the drafts count is newer than the recorded set and every captured screen hides it at zero',
  },
  MyClimbLater: {
    response: { data: { myClimbLater: [] } },
    reason: 'the list is newer than the recorded set, and every captured screen hides it when empty',
  },
};
