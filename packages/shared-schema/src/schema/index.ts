import { referralTypeDefs } from './referrals';
import { instagramArtworkTypeDefs } from './instagram-artwork';
import { adminBoardsTypeDefs } from './admin-boards';
import { privacyTypeDefs } from './privacy';
import { scalarTypeDefs } from './scalars';
import { climbTypeDefs } from './climb';
import { queueTypeDefs } from './queue';
import { sessionTypeDefs } from './session';
import { boardConfigTypeDefs } from './board-config';
import { userTypeDefs } from './user';
import { favoritesTypeDefs } from './favorites';
import { boardLevelTypeDefs } from './board-level';
import { climbLaterTypeDefs } from './climb-later';
import { ticksTypeDefs } from './ticks';
import { sessionPreviewTypeDefs } from './session-preview';
import { activityFeedTypeDefs } from './activity-feed';
import { crewFeedTypeDefs } from './crew-feed';
import { climbLogsTypeDefs } from './climb-logs';
import { profileStatsTypeDefs } from './profile-stats';
import { profileSummaryTypeDefs } from './profile-summary';
import { profileBenchmarksTypeDefs } from './profile-benchmarks';
import { playlistsTypeDefs } from './playlists';
import { smartPlaylistsTypeDefs } from './smart-playlists';
import { boardEntitiesTypeDefs } from './board-entities';
import { gymsTypeDefs } from './gyms';
import { gymKiosksTypeDefs } from './gym-kiosks';
import { gymActivityStatsTypeDefs } from './gym-activity-stats';
import { setterSitemapTypeDefs } from './setter-sitemap';
import { notificationsTypeDefs } from './notifications';
import { proposalsTypeDefs } from './proposals';
import { socialTypeDefs } from './social';
import { commentTypeDefs } from './comments';
import { newClimbFeedTypeDefs } from './new-climb-feed';
import { publicClimbRelatedContentTypeDefs } from './public-climb-related-content';
import { queriesTypeDefs } from './queries';
import { mutationsTypeDefs } from './mutations';
import { subscriptionsTypeDefs } from './subscriptions';
import { eventsTypeDefs } from './events';
import { boardPresenceTypeDefs } from './board-presence';
import { controllerTypeDefs } from './controller';
import { feedbackTypeDefs } from './feedback';
import { qaTypeDefs } from './qa';
import { hostedBetaTypeDefs } from './hosted-beta';
import { climbVideosTypeDefs } from './climb-videos';
import { sessionDetailPageTypeDefs } from './session-detail-page';
import { logExtrasTypeDefs } from './log-extras';
import { climbVideoReportsTypeDefs } from './climb-video-reports';
import { climbVideoNotificationsTypeDefs } from './climb-video-notifications';
import { climbVideoWatchesTypeDefs } from './climb-video-watches';
import { climberReportsTypeDefs } from './climber-reports';
import { betaLinkReportsTypeDefs } from './beta-link-reports';
import { commentReportsTypeDefs } from './comment-reports';
import { gymGuestWifiTypeDefs } from './gym-guest-wifi';
import { gymNoticesTypeDefs } from './gym-notices';
import { reportNoticesTypeDefs } from './report-notices';
import { betaLinksTypeDefs } from './beta-links';
import { integrationsTypeDefs } from './integrations';
import { syncTypeDefs } from './sync';
import { locationSyncAdminTypeDefs } from './location-sync-admin';
import { gymOwnerReassignTypeDefs } from './gym-owner-reassign';
import { holdOutlineOverridesTypeDefs } from './hold-outline-overrides';
import { sprayWallsTypeDefs, sprayWallResetTypeDefs, sprayWallModerationTypeDefs } from './spray-walls';
import { sprayDetectionTypeDefs } from './spray-detection';
import { sprayTrainingTypeDefs } from './spray-training';
import { sessionWorkoutsTypeDefs } from './session-workouts';
import { partnerSessionHistoryTypeDefs } from './partner-session-history';
import { userDataExportTypeDefs } from './user-data-export';
import { analyticsConsentTypeDefs } from './analytics-consent';
import { oauthClientsTypeDefs } from './oauth-clients';
import { partnerDeveloperEmailTypeDefs } from './partner-developer-email';
import { adminPartnerAppsTypeDefs } from './admin-partner-apps';
import { partnerWebhooksTypeDefs } from './partner-webhooks';
import { appWorkoutsTypeDefs } from './app-workouts';
import { connectedAppsTypeDefs } from './connected-apps';
import { appleAdsAttributionTypeDefs } from './apple-ads-attribution';
import { releaseContextTypeDefs } from './release-context';
import { cncPacksTypeDefs } from './cnc-packs';
import { offlineWriteDeliveryTypeDefs } from './offline-write-delivery';
import { directoryReportsTypeDefs } from './directory-reports';
import { newBenchmarksTypeDefs } from './new-benchmarks';
import { weekOnBoardTypeDefs } from './week-on-board';
import { logbookImportTypeDefs } from './logbook-import';
import { logbookSessionsTypeDefs } from './logbook-sessions';
import { userBlocksTypeDefs } from './user-blocks';
import { compsTypeDefs } from './comps';
import { compLiveTypeDefs } from './comp-live';
import { compEntriesTypeDefs } from './comp-entries';
import { boardSetupSourceTypeDefs } from './board-setup-source';
import { gymPicksTypeDefs } from './gym-picks';
import { gymTodayTypeDefs } from './gym-today';
import { contributionsTypeDefs } from './contributions';

export const typeDefs = [
  referralTypeDefs,
  offlineWriteDeliveryTypeDefs,
  adminBoardsTypeDefs,
  releaseContextTypeDefs,
  appleAdsAttributionTypeDefs,
  privacyTypeDefs,
  scalarTypeDefs,
  climbTypeDefs,
  queueTypeDefs,
  sessionTypeDefs,
  boardConfigTypeDefs,
  userTypeDefs,
  favoritesTypeDefs,
  boardLevelTypeDefs,
  climbLaterTypeDefs,
  ticksTypeDefs,
  crewFeedTypeDefs,
  activityFeedTypeDefs,
  sessionPreviewTypeDefs,
  climbLogsTypeDefs,
  profileStatsTypeDefs,
  profileSummaryTypeDefs,
  instagramArtworkTypeDefs,
  profileBenchmarksTypeDefs,
  playlistsTypeDefs,
  smartPlaylistsTypeDefs,
  boardEntitiesTypeDefs,
  gymsTypeDefs,
  gymKiosksTypeDefs,
  gymActivityStatsTypeDefs,
  setterSitemapTypeDefs,
  notificationsTypeDefs,
  proposalsTypeDefs,
  socialTypeDefs,
  commentTypeDefs,
  newClimbFeedTypeDefs,
  publicClimbRelatedContentTypeDefs,
  betaLinksTypeDefs,
  hostedBetaTypeDefs,
  climbVideosTypeDefs,
  sessionDetailPageTypeDefs,
  logExtrasTypeDefs,
  climbVideoReportsTypeDefs,
  climbVideoWatchesTypeDefs,
  climbVideoNotificationsTypeDefs,
  climberReportsTypeDefs,
  betaLinkReportsTypeDefs,
  commentReportsTypeDefs,
  reportNoticesTypeDefs,
  integrationsTypeDefs,
  syncTypeDefs,
  locationSyncAdminTypeDefs,
  gymOwnerReassignTypeDefs,
  holdOutlineOverridesTypeDefs,
  sprayWallsTypeDefs,
  sprayDetectionTypeDefs,
  sprayTrainingTypeDefs,
  sessionWorkoutsTypeDefs,
  partnerSessionHistoryTypeDefs,
  sprayWallResetTypeDefs,
  sprayWallModerationTypeDefs,
  cncPacksTypeDefs,
  queriesTypeDefs,
  mutationsTypeDefs,
  subscriptionsTypeDefs,
  eventsTypeDefs,
  controllerTypeDefs,
  feedbackTypeDefs,
  qaTypeDefs,
  boardPresenceTypeDefs,
  userDataExportTypeDefs,
  analyticsConsentTypeDefs,
  oauthClientsTypeDefs,
  partnerDeveloperEmailTypeDefs,
  adminPartnerAppsTypeDefs,
  partnerWebhooksTypeDefs,
  appWorkoutsTypeDefs,
  connectedAppsTypeDefs,
  directoryReportsTypeDefs,
  newBenchmarksTypeDefs,
  weekOnBoardTypeDefs,
  logbookImportTypeDefs,
  logbookSessionsTypeDefs,
  userBlocksTypeDefs,
  compsTypeDefs,
  compLiveTypeDefs,
  compEntriesTypeDefs,
  gymPicksTypeDefs,
  gymTodayTypeDefs,
  gymGuestWifiTypeDefs,
  gymNoticesTypeDefs,
  boardSetupSourceTypeDefs,
  contributionsTypeDefs,
];
