// @boardsesh/analytics — platform-neutral PostHog wrapper shared by web and
// mobile. The two apps supply their own SDK client (posthog-js-lite /
// posthog-react-native); everything that would otherwise be duplicated — the
// wrapper surface, prop sanitization, mobile's identity state machine, and the
// cross-platform event names — lives here.
export type { AnalyticsCaptureOptions, AnalyticsProperties, AnalyticsPropertyValue, PostHogClient } from './client';
export { sanitizeForPosthog } from './sanitize';
export {
  createFeatureFlagRequestDeduplicator,
  type FeatureFlagResponse,
  type FeatureFlagRequestDeduplicatorOptions,
} from './feature-flag-request-deduplicator';
export { sanitizeErrorForAnalytics } from './sanitize-error';
export {
  createAnalytics,
  type AnalyticsApi,
  type AnalyticsEventProperties,
  type CreateAnalyticsOptions,
} from './create-analytics';
export {
  createSessionEventSampler,
  type AnalyticsEventSampler,
  type AnalyticsEventSamplingResult,
} from './event-sampling';
export {
  reconcileAnalyticsIdentity,
  type AnalyticsIdentityAction,
  type IdentityClient,
  type ReconcileAnalyticsIdentityInput,
} from './reconcile-identity';
export { SHARED_EVENTS, type SharedEventKey, type SharedEventName } from './events';
export { parseAccountCreationReceipt, type AccountCreationReceipt } from './account-creation';
// Release-watch props on BLE Picker Devices Resolved (2.7): one picker session each.
export { blePickerSessionProps, type BlePickerSessionInput, type BlePickerSessionProps } from './ble-picker-events';
// Props shared by more than one event, built in one place so the emitters agree.
export {
  ANALYTICS_BOARD_TYPES,
  boardTypeProperty,
  type AnalyticsBoardType,
  type BoardTypeProperty,
} from './board-type-property';
export {
  loginProviderProperties,
  type LoginAuthMethod,
  type LoginProvider,
  type LoginProviderProperties,
} from './login-provider';
// Board render mode telemetry (issue #2202). Cross-platform (SHARED_EVENTS),
// unlike the gym funnel below — mobile fires every one of these today.
export {
  buildBoardRenderTelemetryProps,
  boardRenderSettingsChanged,
  boardRenderPresetApplied,
  boardLookStepShown,
  boardLookStepResolved,
  boardRenderFailed,
  classifyBoardRenderErrorCode,
  type BoardRenderMode,
  type GlowFalloff,
  type GlowFalloffSource,
  type BoardRenderEffectiveSettings,
  type BoardRenderContext,
  type BoardRenderTelemetryProps,
  type BoardRenderPayload,
  type BoardRenderSettingsChangedInput,
  type BoardRenderPresetAppliedInput,
  type BoardRenderPresetSurface,
  type BoardLookOptionId,
  type BoardLookStepOutcome,
  type BoardLookStepShownInput,
  type BoardLookStepResolvedInput,
  type BoardRenderFailureSurface,
  type BoardRenderFailureStage,
  type BoardRenderNativeFailureKind,
  type BoardRenderStallState,
  type BoardRenderImageLoadFailureKind,
  type BoardRenderConfigFailureKind,
  type BoardRenderFailureKind,
  type BoardRenderErrorCode,
  type BoardRenderFailureFields,
  type BoardRenderFailedInput,
} from './board-render-events';
// Spray wall telemetry (epic #5346). Cross-platform names, mobile-only call
// sites today — www has no wall surface. Outcomes only: one event per wall per
// step, and nothing that identifies a wall or what is on it.
export {
  sprayWallPhotoPicked,
  sprayWallUploadFinished,
  sprayWallDetectionFinished,
  sprayHoldsReviewed,
  sprayWallBindStalled,
  sprayWallResetStarted,
  sprayWallHoldsRemovedInUse,
  climbRemixedFromBroken,
  SPRAY_ROLLOUT_GATES,
  type SprayWallPayload,
  type SprayPhotoSource,
  type SprayUploadOutcome,
  type SprayDetectionOutcome,
  type SprayBindStage,
  type SprayWallBindStalledProps,
  type SprayWallPhotoPickedProps,
  type SprayWallUploadFinishedProps,
  type SprayWallDetectionFinishedProps,
  type SprayHoldsReviewedProps,
  type SprayResetSurface,
  type SprayWallResetStartedProps,
  type SprayWallHoldsRemovedInUseProps,
  type SprayRemixSurface,
  type ClimbRemixedFromBrokenProps,
} from './spray-wall-events';
// The gym finders (the wizard's "Which gym?" and the gym map). Mobile only,
// and like the spray events they name no gym, place or climber.
export {
  gymFinderGymPicked,
  gymFinderAddMyGymTapped,
  gymFinderSearchUsed,
  gymFinderLocateTapped,
  gymCreated,
  type GymCreatedSurface,
  type GymCreatedProps,
  type GymLocationSource,
  type GymFinderSurface,
  type GymFinderPickSection,
  type GymFinderSearchKind,
  type GymFinderGymPickedProps,
  type GymFinderSurfaceProps,
  type GymFinderSearchUsedProps,
} from './gym-finder-events';
// Board QR scans (#4415). A cross-platform name, www-only call site today; the
// `app` surface is for the app's own landing. Names no board, like the spray
// events above.
export {
  boardQrScanned,
  parseBoardQrLanding,
  BOARD_QR_MEDIUMS,
  type BoardQrMedium,
  type BoardQrLanding,
  type BoardQrSurface,
  type BoardQrScannedInput,
  type BoardQrScannedProps,
  type BoardQrPayload,
} from './board-qr-events';
// Climb, board-list, setter and playlist QR scans: the code a public page shows
// on a laptop. Same contract as the board scans above; names no climb, board,
// setter or playlist.
export {
  climbQrScanned,
  listQrScanned,
  setterQrScanned,
  playlistQrScanned,
  homeQrScanned,
  parseClimbQrLanding,
  CLIMB_QR_MEDIUMS,
  type ClimbQrMedium,
  type ClimbQrLanding,
  type ClimbQrSurface,
  type ClimbQrScannedInput,
  type ClimbQrScannedProps,
} from './climb-qr-events';
// Queue navigation (#6940): Next / Previous and queue-sheet opens. Mobile-only
// call sites today; `Queue Navigation` is the name www fired before W-16.
export {
  queueNavigation,
  driveModeEnded,
  driveModeStarted,
  type DriveModeEndReason,
  type DriveModeStartedBy,
  type DriveModeTakenBy,
  type DriveModeEndedInput,
  type DriveModeEndedProps,
  type DriveModeStartedInput,
  type DriveModeStartedProps,
  queueSheetOpened,
  upNextBucket,
  type QueueNavigationDirection,
  type QueueNavigationMethod,
  type QueueNavigationSurface,
  type QueueNavigationOutcome,
  type QueueNavigationBoard,
  type QueueNavigationArtState,
  type QueueNavigationArtWait,
  type QueueNavigationTrack,
  type QueueNavigationFrom,
  type QueueNavigationUpNextBucket,
  type QueueNavigationWalk,
  type QueueNavigationInput,
  type QueueNavigationProps,
  type QueueNavigationPayload,
  type QueueSheetSurface,
  type QueueSheetOpenedInput,
  type QueueSheetOpenedProps,
} from './queue-navigation-events';
// Logbook search, filter and sort (#6363), with `own` and the screen's open event since #8682. Mobile-only call site.
export {
  LOGBOOK_OPEN_SOURCES,
  logbookOpened,
  logbookSearched,
  logbookFilterChanged,
  logbookSortChanged,
  logbookSessionOpened,
  logbookNotePromptSeen,
  logbookNoteSaved,
  climbLogThreadOpened,
  type LogbookOpenSource,
  type LogbookOpenedInput,
  type LogbookOpenedProps,
  type LogbookChangeSurface,
  type LogbookSortPresetProperty,
  type LogbookEventPayload,
  type LogbookSearchedInput,
  type LogbookSearchedProps,
  type LogbookFilterChangedInput,
  type LogbookFilterChangedProps,
  type LogbookSortChangedInput,
  type LogbookSortChangedProps,
  type LogbookSessionOpenSource,
  type LogbookSessionOpenedInput,
  type LogbookSessionOpenedProps,
  type LogbookNoteSurface,
  type LogbookNoteResult,
  type LogbookNotePromptSeenInput,
  type LogbookNotePromptSeenProps,
  type LogbookNoteSavedInput,
  type LogbookNoteSavedProps,
  type ClimbLogThreadSurface,
  type ClimbLogThreadOpenedInput,
  type ClimbLogThreadOpenedProps,
} from './logbook-events';
export {
  PROFILE_TAB_IDS,
  PROFILE_CHART_IDS,
  type ProfileTabId,
  type ProfileChartId,
  type ProfileChartAction,
  type ProfileTabSwitchedProps,
  type ProfileChartInteractedProps,
} from './profile-events';
export {
  wallControlPreviewReason,
  type WallControlPreviewReason,
  type WallControlPreviewReasonInput,
} from './wall-control-events';
export {
  buildCohortPersonProperties,
  type CohortProfileInput,
  type CohortPersonProperties,
} from './cohort-person-properties';
// www-only gym funnel (epic #4372 / issue #4374). Kept out of SHARED_EVENTS on
// purpose — that catalog is scoped to events BOTH platforms fire, and the gym
// directory, claim flow and manage console have no mobile counterpart.
export {
  GYM_FUNNEL_EVENTS,
  GYM_QR_MEDIUMS,
  GYM_QR_SRC_PARAM,
  GYM_QR_MEDIUM_PARAM,
  GYM_QR_SRC_VALUE,
  gymClaimCtaClicked,
  gymClaimSubmitted,
  gymClaimResult,
  gymQrScanned,
  gymPageCtaClicked,
  gymManageTabViewed,
  gymDirectorySearched,
  gymOpenInAppClicked,
  parseGymQrLanding,
  parseQrLanding,
  GYM_PAGE_QR_MEDIUMS,
  buildGymQrHref,
  stripGymQrParams,
  type GymFunnelEventKey,
  type GymFunnelEventName,
  type GymFunnelPayload,
  type GymClaimViewerState,
  type GymClaimPlacement,
  type GymClaimSubmitMethod,
  type GymClaimResultStatus,
  type GymQrMedium,
  type GymPageQrMedium,
  type GymPageQrLanding,
  type GymPageCta,
  type GymManageTabName,
  type GymClaimCtaClickedInput,
  type GymClaimSubmittedInput,
  type GymClaimResultInput,
  type GymQrScannedInput,
  type GymPageCtaClickedInput,
  type GymManageTabViewedInput,
  type GymDirectorySearchedInput,
  type GymOpenInAppClickedInput,
  type GymOpenInAppClickedProperties,
  type GymQrSearchParams,
  type GymQrLanding,
} from './gym-funnel';
// The www /support page (#2 of the Q4 support plan). www-only, like the gym
// funnel; the app's support link is SHARED_EVENTS.SupportLinkTapped.
export {
  SUPPORT_EVENTS,
  supportCtaClicked,
  type SupportCadence,
  type SupportCtaClickedInput,
  type SupportCtaCurrency,
  type SupportCtaPlacement,
  type SupportEventName,
  type SupportEventPayload,
} from './support-events';
// www-only CNC build-pack funnel (plan section B6). Out of SHARED_EVENTS for the
// same reason as the gym funnel above: /build-plans has no mobile counterpart.
export {
  CNC_FUNNEL_EVENTS,
  cncBuildPlansPageViewed,
  cncConfiguratorChanged,
  cncArtworkPlaced,
  cncPreviewRequested,
  cncCheckoutStarted,
  type CncFunnelEventKey,
  type CncFunnelEventName,
  type CncFunnelPayload,
  type CncTier,
  type CncConfiguratorStep,
  type CncConfigProps,
  type CncPageViewedInput,
  type CncConfiguratorChangedInput,
  type CncArtworkPlacedInput,
  type CncPreviewRequestedInput,
  type CncCheckoutStartedInput,
} from './cnc-funnel';
// The `FEATURE_FLAG_OVERRIDES` syntax, read by www's server flags and by the
// backend's developer-console check, so one env line means the same to both.
export { FEATURE_FLAG_OVERRIDES_ENV, parseFeatureFlagOverrides } from './feature-flag-overrides';

// Website journey clicks, with the same vocabulary for all public pages.
export {
  WEBSITE_JOURNEY_EVENTS,
  WEBSITE_JOURNEY_PLACEMENTS,
  webAppOpened,
  compatibilityBoardSelected,
  importPathChosen,
  spraywallPathClicked,
  navLinkClicked,
  gymClaimPathClicked,
  partnerContactClicked,
  buildPlansPathClicked,
  type WebsiteJourneyPlacement,
  type WebsiteCompatibilityBoard,
  type WebsiteImportPath,
  type WebsiteNavArea,
  type WebsiteNavTarget,
  type WebsiteJourneyEvent,
} from './website-journey-events';

// The one-scroll Profile (#8682), mobile only. Out of SHARED_EVENTS while
// events.ts sits at its length ceiling.
export {
  PROFILE_SUMMARY_EVENTS,
  PROFILE_SUMMARY_TAP_SECTIONS,
  importHintEvent,
  profileScopeChanged,
  profileSectionTapped,
  profileSectionsEdited,
  recapPlayed,
  recapShared,
  type ImportHintAction,
  type ProfileSummaryEventName,
  type ProfileSummaryEventPayload,
  type ProfileSummaryPeriodProperty,
  type ProfileSummaryTapSection,
  type RecapKindProperty,
  type RecapOpenSource,
  type RecapPeriodProperty,
  type RecapShareOutcome,
} from './profile-summary-events';

// "Bring your logbook" (mobile, behind `logbook-import-onboarding`). Out of
// SHARED_EVENTS like the gym funnel: www has no logbook import.
export {
  LOGBOOK_IMPORT_EVENTS,
  LOGBOOK_IMPORT_ENTRIES,
  LOGBOOK_REPLAY_SOURCES,
  logbookImportOpened,
  logbookImportCardAction,
  logbookReplayClosed,
  logbookFileImport,
  logbookImportRequested,
  toLogbookImportEntry,
  toLogbookReplaySource,
  type LogbookImportEventName,
  type LogbookImportEntry,
  type LogbookReplaySource,
  type LogbookImportCard,
  type LogbookImportCardActionKind,
  type LogbookImportCardState,
  type LogbookFileImportOutcome,
  type LogbookFileImportStage,
  type LogbookImportOpenedProps,
  type LogbookImportCardActionProps,
  type LogbookReplayClosedProps,
  type LogbookFileImportProps,
  type LogbookImportRequestedProps,
} from './logbook-import-events';

// "New here?" gym picks (mobile). Out of SHARED_EVENTS: www has no picks.
export {
  GYM_PICK_EVENTS,
  GYM_PICK_SURFACES,
  GYM_PICK_BINDS,
  gymPickOpened,
  type GymPickEventName,
  type GymPickSurface,
  type GymPickBindProperty,
  type GymPickOpenedProps,
} from './gym-pick-events';

// Links to a gym's page (mobile). Out of SHARED_EVENTS: www has none.
export {
  GYM_LINK_EVENTS,
  GYM_LINK_SURFACES,
  gymLinkTapped,
  type GymLinkEventName,
  type GymLinkSurface,
  type GymLinkTappedProps,
} from './gym-link-events';

// Compare tries (mobile). Out of SHARED_EVENTS: www has no Compare.
export {
  COMPARE_EVENTS,
  COMPARE_SOURCES,
  COMPARE_SURFACES,
  compareMoveLinedUp,
  compareOpened,
  comparePickFailed,
  type CompareAgainst,
  type CompareEventName,
  type CompareModeProperty,
  type CompareMoveLinedUpProps,
  type CompareOpenedProps,
  type ComparePickFailedProps,
  type ComparePickFailure,
  type CompareSource,
  type CompareSurface,
} from './video-events';

// The steps of a video import (mobile). Out of SHARED_EVENTS: www imports none.
export {
  VIDEO_IMPORT_EVENTS,
  videoHoldSearchUsed,
  videoImportAbandoned,
  videoImportChecked,
  videoImportEnded,
  videoImportPicked,
  videoImportStarted,
  videoImportStepReached,
  videoImportTrims,
  videoImportUndone,
  videoPostConfirmed,
  videoSharedOut,
  type VideoImportAccess,
  type VideoImportEvent,
  type VideoImportResult,
  type VideoImportStep,
  type VideoImportSurface,
  type VideoPostSurface,
  type VideoShareTarget,
  type VideoUndoRefusal,
  type VideoUndoScope,
} from './video-import-events';

// A climber's own video on a climb (mobile). Out of SHARED_EVENTS: www posts none.
export {
  VIDEO_POST_EVENTS,
  videoMadeSmaller,
  type VideoMadeSmallerOutcome,
  type VideoMadeSmallerProps,
  type VideoPostEventName,
} from './video-post-events';

// How long the first swipe between those videos takes (mobile). Out of SHARED_EVENTS: www plays none.
export {
  VIDEO_PLAYER_EVENTS,
  betaVideoOpened,
  videoSwipeTimed,
  type VideoPlayerEventName,
  type VideoOpenedSource,
  type VideoSwipeOutcome,
  type VideoSwipeTimedProps,
} from './video-player-events';

// Saving a climb for later (mobile, #6002). Out of SHARED_EVENTS: www has no save button.
export {
  CLIMB_LATER_EVENTS,
  climbLaterIntroResolved,
  climbLaterIntroShown,
  climbLaterShelfShown,
  climbLaterShelfTapped,
  climbLaterToggled,
  type ClimbLaterEventName,
  type ClimbLaterIntroChoice,
  type ClimbLaterIntroShownProps,
  type ClimbLaterShelfShownProps,
  type ClimbLaterShelfTappedProps,
  type ClimbLaterSource,
  type ClimbLaterToggledProps,
} from './climb-later-events';

// How a long-running task ended (mobile). Out of SHARED_EVENTS: www has none.
export * from './long-task-events';
