/** Every module of shared operations the app imports from, for the checks in `screenshot-fixture-drift.test.ts`. */
import * as sharedOperations from '@boardsesh/graphql/operations';
import * as sharedTicks from '@boardsesh/graphql/operations/ticks';
import * as sharedSprayWalls from '@boardsesh/graphql/operations/spray-walls';
import * as sharedSprayDetection from '@boardsesh/graphql/operations/spray-detection';
import * as sharedSprayTraining from '@boardsesh/graphql/operations/spray-training';
import * as sharedAccount from '@boardsesh/graphql/operations/account';
import * as sharedUserDataExport from '@boardsesh/graphql/operations/user-data-export';
import * as sharedActivityFeed from '@boardsesh/graphql/operations/activity-feed';
import * as sharedBetaLinks from '@boardsesh/graphql/operations/beta-links';
import * as sharedBoardPresence from '@boardsesh/graphql/operations/board-presence';
import * as sharedBoards from '@boardsesh/graphql/operations/boards';
import * as sharedVideoBoards from '@boardsesh/graphql/operations/video-boards';
import * as sharedFavorites from '@boardsesh/graphql/operations/favorites';
import * as sharedGyms from '@boardsesh/graphql/operations/gyms';
import * as sharedIntegrations from '@boardsesh/graphql/operations/integrations';
import * as sharedConnectedApps from '@boardsesh/graphql/operations/connected-apps';
import * as sharedLiveSessions from '@boardsesh/graphql/operations/live-sessions';
import * as sharedNewClimbFeed from '@boardsesh/graphql/operations/new-climb-feed';
import * as sharedPlaylists from '@boardsesh/graphql/operations/playlists';
import * as sharedProposals from '@boardsesh/graphql/operations/proposals';
import * as sharedQa from '@boardsesh/graphql/operations/qa';
import * as sharedQueueSession from '@boardsesh/graphql/operations/queue-session';
import * as sharedSessionWorkouts from '@boardsesh/graphql/operations/session-workouts';
import * as sharedAppWorkouts from '@boardsesh/graphql/operations/app-workouts';
import * as sharedPartnerSessionHistory from '@boardsesh/graphql/operations/partner-session-history';
import * as sharedPrivacy from '@boardsesh/graphql/operations/privacy';
import * as sharedNotifications from '@boardsesh/graphql/operations/notifications';
import * as sharedAnalyticsConsent from '@boardsesh/graphql/operations/analytics-consent';
import * as sharedAppleAdsAttribution from '@boardsesh/graphql/operations/apple-ads-attribution';
import * as sharedOfflineWriteDelivery from '@boardsesh/graphql/operations/offline-write-delivery';
import * as sharedDirectoryReports from '@boardsesh/graphql/operations/directory-reports';
import * as sharedClimbVideos from '@boardsesh/graphql/operations/climb-videos';
import * as sharedLogExtras from '@boardsesh/graphql/operations/log-extras';
import * as sharedClimbVideoNotifications from '@boardsesh/graphql/operations/climb-video-notifications';
import * as sharedClimbVideoReports from '@boardsesh/graphql/operations/climb-video-reports';
import * as sharedClimbVideoWatches from '@boardsesh/graphql/operations/climb-video-watches';
import * as sharedClimberReports from '@boardsesh/graphql/operations/climber-reports';
import * as sharedCommentReports from '@boardsesh/graphql/operations/comment-reports';
import * as sharedBetaLinkReports from '@boardsesh/graphql/operations/beta-link-reports';
import * as sharedGymBeacons from '@boardsesh/graphql/operations/gym-beacons';
import * as sharedGymGuestWifi from '@boardsesh/graphql/operations/gym-guest-wifi';
import * as sharedGymNotices from '@boardsesh/graphql/operations/gym-notices';
import * as sharedGymToday from '@boardsesh/graphql/operations/gym-today';
import * as sharedUserBlocks from '@boardsesh/graphql/operations/user-blocks';
import * as sharedClimbStats from '@boardsesh/graphql/operations/climb-stats-for-angles';
import * as sharedWeekOnBoard from '@boardsesh/graphql/operations/week-on-board';

export const SHARED_OPERATION_MODULES: Record<string, Record<string, unknown>> = {
  '@boardsesh/graphql/operations/offline-write-delivery': sharedOfflineWriteDelivery,
  '@boardsesh/graphql/operations/directory-reports': sharedDirectoryReports,
  '@boardsesh/graphql/operations/apple-ads-attribution': sharedAppleAdsAttribution,
  '@boardsesh/graphql/operations/privacy': sharedPrivacy,
  '@boardsesh/graphql/operations/analytics-consent': sharedAnalyticsConsent,
  '@boardsesh/graphql/operations/notifications': sharedNotifications,
  '@boardsesh/graphql/operations': sharedOperations,
  '@boardsesh/graphql/operations/ticks': sharedTicks,
  '@boardsesh/graphql/operations/spray-walls': sharedSprayWalls,
  '@boardsesh/graphql/operations/spray-detection': sharedSprayDetection,
  '@boardsesh/graphql/operations/spray-training': sharedSprayTraining,
  '@boardsesh/graphql/operations/account': sharedAccount,
  '@boardsesh/graphql/operations/user-data-export': sharedUserDataExport,
  '@boardsesh/graphql/operations/activity-feed': sharedActivityFeed,
  '@boardsesh/graphql/operations/beta-links': sharedBetaLinks,
  '@boardsesh/graphql/operations/board-presence': sharedBoardPresence,
  '@boardsesh/graphql/operations/boards': sharedBoards,
  '@boardsesh/graphql/operations/video-boards': sharedVideoBoards,
  '@boardsesh/graphql/operations/favorites': sharedFavorites,
  '@boardsesh/graphql/operations/gyms': sharedGyms,
  '@boardsesh/graphql/operations/integrations': sharedIntegrations,
  '@boardsesh/graphql/operations/connected-apps': sharedConnectedApps,
  '@boardsesh/graphql/operations/live-sessions': sharedLiveSessions,
  '@boardsesh/graphql/operations/new-climb-feed': sharedNewClimbFeed,
  '@boardsesh/graphql/operations/playlists': sharedPlaylists,
  '@boardsesh/graphql/operations/proposals': sharedProposals,
  '@boardsesh/graphql/operations/qa': sharedQa,
  '@boardsesh/graphql/operations/queue-session': sharedQueueSession,
  '@boardsesh/graphql/operations/session-workouts': sharedSessionWorkouts,
  '@boardsesh/graphql/operations/app-workouts': sharedAppWorkouts,
  '@boardsesh/graphql/operations/partner-session-history': sharedPartnerSessionHistory,
  '@boardsesh/graphql/operations/climb-videos': sharedClimbVideos,
  '@boardsesh/graphql/operations/log-extras': sharedLogExtras,
  '@boardsesh/graphql/operations/climb-video-notifications': sharedClimbVideoNotifications,
  '@boardsesh/graphql/operations/climb-video-reports': sharedClimbVideoReports,
  '@boardsesh/graphql/operations/climb-video-watches': sharedClimbVideoWatches,
  '@boardsesh/graphql/operations/climber-reports': sharedClimberReports,
  '@boardsesh/graphql/operations/comment-reports': sharedCommentReports,
  '@boardsesh/graphql/operations/beta-link-reports': sharedBetaLinkReports,
  '@boardsesh/graphql/operations/gym-beacons': sharedGymBeacons,
  '@boardsesh/graphql/operations/gym-guest-wifi': sharedGymGuestWifi,
  '@boardsesh/graphql/operations/gym-notices': sharedGymNotices,
  '@boardsesh/graphql/operations/gym-today': sharedGymToday,
  '@boardsesh/graphql/operations/user-blocks': sharedUserBlocks,
  '@boardsesh/graphql/operations/week-on-board': sharedWeekOnBoard,
  '@boardsesh/graphql/operations/climb-stats-for-angles': sharedClimbStats,
};
