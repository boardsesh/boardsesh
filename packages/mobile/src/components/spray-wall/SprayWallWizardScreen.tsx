// "Add a spray wall", end to end (epic #5346, SW-09).
//
// Photograph it → optionally mark its corners → upload → let the server
// suggest holds → correct them → pick the background → pick hold lighting →
// name it (prefilled) → publish. One route: the steps share
// state that must survive going back (`add-wall-machine.ts` is the transition
// table), and two of them — the anchors and the hold editor — are full-screen
// pan-and-pinch surfaces, which `docs/mobile/mobile-sheets-vs-routes.md` rule 3 puts on
// a route rather than in a sheet.
//
// Everything that can fail, fails into somewhere the climber can act:
//
//  - the camera says no               → the step stays put and says so
//  - the upload dies halfway          → "Try again" retries the UPLOAD, against
//                                       the wall that already exists
//  - this build cannot suggest holds  → straight into the editor, manual
//  - detection blows up               → same place, with a different sentence
//  - publish is refused               → the draft is still there; retry or leave
//
// And leaving mid-flow is not a failure at all: from the upload onwards the wall
// and its one draft version live on the server, so closing the app and coming
// back tomorrow finds the work waiting (`docs/product/spray-walls.md`, "One open draft
// per wall").
//
// The same flow builds a RESET (`resetOfWallUuid`). `resetSprayWall` clones the
// old wall's settings into a new, unfinished wall, so the run skips the details
// step and rejoins at the photo like any resumed wall. Its first publish
// archives the old wall (`docs/product/spray-walls.md`, "Archive and reset").

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS, sprayHoldsReviewed, sprayWallPhotoPicked, sprayWallUploadFinished } from '@boardsesh/analytics';
import { trackSprayEvent } from '../../lib/spray/spray-telemetry';
import type { UserBoard } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { Button } from '../Button';
import { ActivityIndicator } from '../ActivityIndicator';
import { PressableSurface } from '../PressableSurface';
import { SprayCornerStep } from './SprayCornerStep';
import { SprayPhotoAdjustStep } from './SprayPhotoAdjustStep';
import {
  confirmDiscardSprayEdits,
  SprayHoldEditorScreen,
  type SprayEditorNotice,
  type SprayHoldSaveSummary,
} from '../outline-editor/SprayHoldEditorScreen';
import type { SprayHoldCandidate } from '../outline-editor/spray-hold-editor-types';
import { SprayTrainingConsentField } from '../board-discovery/BoardMetaFields';
import { useSprayWallBuilder } from '../board-discovery/use-spray-wall-builder';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { useProfile } from '../../lib/graphql/hooks';
import { useAuth } from '../../providers/auth-provider';
import { useTheme } from '../../providers/theme-provider';
import {
  ownHeaderRight,
  useHeaderActions,
  type HeaderLeadingAction,
  type HeaderTrailingAction,
} from '../../hooks/use-header-actions';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { useToast } from '../../providers/toast-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { withAlpha } from '../../theme/colors';
import { selectByVariant } from '../../theme/variants/select-by-variant';
import { useConnectivityField } from '../../lib/connectivity/use-connectivity';
import { getConnectivitySnapshot, type ConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { classifySprayUploadFailure, sprayUploadNotice, type SprayUploadNotice } from './spray-upload-notice';
import { track } from '../../lib/analytics';
import { hapticSelection } from '../../lib/haptics';
import { addErrorBreadcrumb, reportError } from '../../lib/error-reporting';
import { openExternalUrl } from '../../lib/open-url';
import { buildHelpUrl } from '../../lib/help-url';
import {
  extractGraphqlCode,
  isSprayWallVisibilityOwnerOnlyError,
  sprayWallLifecycleRefusal,
} from '../../lib/graphql/extract-error-message';
import { sprayWallLifecycleMessage } from '../../lib/spray/spray-lifecycle-copy';
import { sprayCapFromErrorCode, sprayCapMessage } from '../../lib/spray/spray-cap-copy';
import { useActivateBoard } from '../../lib/boards/use-activate-board';
import { activatePublishedSprayWall } from '../../lib/spray/activate-published-spray-wall';
import { DONE_EXIT_OFFER_MS, PostPublishStalledError, runPostPublishBind } from '../../lib/spray/post-publish-bind';
import type { BoardReturnTo } from '../../lib/boards/board-return-to';
import { fetchSprayWallResetSource, invalidateSprayWallRenderData } from '../../lib/spray/spray-wall-loader';
import { settleArchivedSprayWall } from '../../lib/spray/settle-archived-spray-wall';
import { prefetchSprayWallDraft } from '../../lib/spray/use-spray-wall-draft';
import {
  fetchSprayWallVersions,
  useCreateSprayWall,
  useCreateSprayWallVersion,
  useDiscardSprayWallDraft,
  useMySprayWalls,
  useMySprayWallLifecycle,
  usePublishSprayWallVersion,
  useResetSprayWall,
  useUpdateSprayWallDetails,
  useUpdateSprayWallVisibility,
  type CreatedSprayWall,
} from '../../lib/spray/use-create-spray-wall';
import {
  isSprayWallTrainingConsentSaving,
  useSprayWallTrainingConsentSaving,
} from '../../lib/spray/use-spray-wall-training-consent';
import { SprayWallTrainingConsentRow } from './SprayWallTrainingConsentRow';
import { viewerOwnsSprayWall } from '../board-discovery/spray-detail-rows';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { uploadSprayWallPhoto } from '../../lib/spray/spray-wall-photo-upload';
import { wallCreatedEventProperties, type WallCreatedMeta } from './wall-created-event';
import { SprayDetectionStep } from './SprayDetectionStep';
import { SprayScanPhoto } from './SprayScanPhoto';
import { SprayWallDetailsStep } from './SprayWallDetailsStep';
import { SprayWallLookStep, type SprayLookChoice } from './SprayWallLookStep';
import type { SprayHoldPersistence } from '../outline-editor/use-spray-hold-autosave';
import { useSprayWizardLeaveGuard } from './use-spray-wizard-leave-guard';
import { exitSprayWizard } from './exit-spray-wizard';
import { canPhotographWall } from '../../lib/spray/camera-capability';
import {
  pickWallPhotoFromCamera,
  pickWallPhotoFromLibrary,
  renderWallPhotoEdit,
  rescalePoint,
} from '../../lib/spray/wall-photo';
import { discardLocalPhoto } from '../../lib/spray/discard-local-photo';
import { editCrops, editRotates, editsEqual, isIdentityEdit, type WallPhotoEdit } from '../../lib/spray/photo-edit';
import {
  addWallReducer,
  backLeavesFlow,
  backStaysInFlow as stepsBackInFlow,
  countedSteps as countedStepsFor,
  initialAddWallState,
  isBusy,
  leaveCheckpoint,
  leaveDecision,
  leaveStillApplies,
  type AddWallState,
  type EditorLeaveState,
  type CreatedWall,
  type CreatedWallDraft,
  type DetectionOutcome,
} from './add-wall-machine';
import {
  detailsSeedFromWall,
  findResumableWall,
  planUploadRetry,
  resumeTargetFor,
  startOverPlan,
} from './resume-draft';
import { SPRAY_FORM_MAX_WIDTH, isIpadSprayFlow } from '../../lib/spray/spray-flow-presentation';

/** Widest the photo tile is ever drawn. Past this it is a wall on a coffee table. */
const MAX_PREVIEW_WIDTH = 520;

/** The picked photo never takes more than this share of the window's height. */
const MAX_PREVIEW_HEIGHT_SHARE = 0.55;

/**
 * The bind's navigation, taken away from `useActivateBoard`: the wizard leaves
 * by itself once the bind has landed (`runPostPublishBind`), so that whether
 * the dismiss actually took can be watched and, failing that, retried.
 */
const LEAVE_AFTER_BIND = () => {};

/**
 * The machine's first state for this run. A reset and a targeted open have
 * nothing to show until the server answers, so they open on the `resuming`
 * wait; a plain run opens on the photo and asks behind it.
 */
function initialWizardState({
  skipsDetails,
  blocksOnResume,
}: {
  skipsDetails: boolean;
  blocksOnResume: boolean;
}): AddWallState {
  const state = initialAddWallState({ skipsDetails });
  return blocksOnResume ? addWallReducer(state, { type: 'RESUME_CHECK_STARTED' }) : state;
}

/**
 * Reset refusals no retry can fix: the server will say the same thing again.
 * The resume step offers only the way back for these.
 */
const FINAL_RESET_REFUSALS: ReadonlySet<string> = new Set([
  'resetOwnerOnly',
  'archived',
  'resetSourceUnpublished',
  'archiveLimitReached',
]);

type SprayWallWizardScreenProps = {
  /** Which tab the flow dismisses back to once the wall is bound. */
  returnTo: BoardReturnTo;
  /**
   * `'onboarding'` when the first-run picker opened the flow: the wall's bind
   * is then the activation bind (the event, the Climbs reveal banner, first
   * run closed out), as the builder's is. See `useActivateBoard`.
   */
  source?: 'onboarding';
  /**
   * The published wall this run replaces, or null for a brand new wall. Set,
   * the run builds that wall's reset clone instead of offering an unfinished
   * wall back.
   */
  resetOfWallUuid?: string | null;
  /** The unfinished wall a progress row or notification opened, if any. */
  wallUuid?: string;
  /** The draft version on `wallUuid` that row or notification points at. */
  versionId?: string;
};

/** Hoisted for `useConnectivityField`: a stable selector keeps one subscription. */
function selectConnectivityReason(snapshot: ConnectivitySnapshot): ConnectivitySnapshot['reason'] {
  return snapshot.reason;
}

export function SprayWallWizardScreen({
  returnTo,
  source,
  resetOfWallUuid = null,
  wallUuid,
  versionId,
}: SprayWallWizardScreenProps) {
  const isReset = resetOfWallUuid != null;
  const countedSteps = countedStepsFor(isReset);
  const { t, i18n } = useTranslation('boards');
  const { systemColors, brandColors, variant } = useTheme();
  const { showToast } = useToast();

  // The photo is the step that decides how many holds the finder misses, so
  // the long version of the advice (with the why) is one tap away, in the
  // language the climber is reading.
  const language = i18n.resolvedLanguage ?? i18n.language;
  const openPhotoGuide = useCallback(() => {
    void openExternalUrl(buildHelpUrl('spray-walls', language), 'spray-wizard-photo-guide');
  }, [language]);

  /**
   * A cap refusal said in the climber's own language, with its number, ahead of
   * anything the server wrote.
   *
   * The wall cap and the version cap are both reachable by ordinary use, and both
   * come back as an English sentence from a resolver. Branching on
   * `extensions.code` — never on that sentence — is what lets the app say the
   * rule and the number instead of relaying a string nobody translated.
   */
  /** The sentence for a network-class upload failure; literal keys for the i18n linter. */
  const uploadNoticeMessage = useCallback(
    (notice: SprayUploadNotice): string => {
      if (notice === 'offlineMode') {
        return t('sprayWizard.upload.offlineMode');
      }
      if (notice === 'noSignal') {
        return t('sprayWizard.upload.noSignal');
      }
      return t('sprayWizard.upload.serverUnreachable');
    },
    [t],
  );
  const capOrServerMessage = useCallback(
    (error: unknown, fallback: string): string => {
      const cap = sprayCapFromErrorCode(extractGraphqlCode(error));
      if (cap) {
        return sprayCapMessage(cap, t);
      }
      const lifecycle = sprayWallLifecycleRefusal(error);
      if (lifecycle) {
        return sprayWallLifecycleMessage(lifecycle, t);
      }
      // Never the server's own words: without a code we map, the message can be
      // anything up to a raw SQL statement with its parameters.
      return fallback;
    },
    [t],
  );
  const router = useRouter();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Launch-fixed: on an iPad the form keeps its capped column inside the Boards
  // sheet however the window is later resized.
  const formColumnCapped = isIpadSprayFlow();
  const bottomInset = useWindowBottomInset();

  // The name a wall gets when nobody types one ("Marco's spray wall"), in the
  // climber's language. The wall is created with it at the upload, so a
  // climber who never types still gets a wall with a name. Without a display
  // name, "My spray wall". A profile that lands after the wall was created
  // leaves that name alone: the details step shows what the wall holds.
  const { isAuthenticated } = useAuth();
  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const profileName = profile?.displayName?.trim();
  const defaultWallName = useMemo(
    () =>
      profileName
        ? t('sprayWizard.details.defaultName', { name: profileName })
        : t('sprayWizard.details.namePlaceholder'),
    [profileName, t],
  );
  const builder = useSprayWallBuilder(null, { defaultName: defaultWallName });
  const [state, dispatch] = useReducer(
    addWallReducer,
    { skipsDetails: isReset, blocksOnResume: isReset || !!wallUuid },
    initialWizardState,
  );
  const wizardWallUuid = state.wall?.wallUuid ?? null;
  const consentSaving = useSprayWallTrainingConsentSaving(wizardWallUuid);
  const busy = isBusy(state) || consentSaving;
  const consentSavingNow = useCallback(
    () => isSprayWallTrainingConsentSaving(queryClient, wizardWallUuid),
    [queryClient, wizardWallUuid],
  );
  // Offline mode, said on the photo step before an upload tries and fails
  // (#5960). Only `reason` is subscribed, not the whole connectivity snapshot.
  const connectivityReason = useConnectivityField(selectConnectivityReason);
  const offlineModeOn = sprayUploadNotice(connectivityReason) === 'offlineMode';
  // Read at the moment a late answer lands (the resume prompt, a leave dialog).
  const stateRef = useRef(state);
  stateRef.current = state;
  const [pickerBusy, setPickerBusy] = useState(false);
  /**
   * The climber answered the resume prompt and the answer is still being acted
   * on (the version read, a start-over's discard). The pickers and the crop
   * wait: a photo picked or a crop started now would be overtaken by the answer.
   */
  const [resumeDeciding, setResumeDeciding] = useState(false);
  const photoControlsBusy = pickerBusy || resumeDeciding || consentSaving;

  const createWall = useCreateSprayWall();
  const createVersion = useCreateSprayWallVersion();
  const publishVersion = usePublishSprayWallVersion();
  // `mutateAsync` is bound once by the MutationObserver; the mutation OBJECTS are
  // fresh literals on every render, so closing over the objects would rebuild
  // every callback below on each commit.
  const createWallAsync = createWall.mutateAsync;
  const createVersionAsync = createVersion.mutateAsync;
  const publishVersionAsync = publishVersion.mutateAsync;
  const updateVisibility = useUpdateSprayWallVisibility();
  const updateVisibilityAsync = updateVisibility.mutateAsync;
  const updateDetails = useUpdateSprayWallDetails();
  const updateDetailsAsync = updateDetails.mutateAsync;

  // The camera is a property of the BINARY and of the DEVICE, not of this
  // bundle: SW-02 put the usage description in 2.6.0, and an iOS simulator has
  // no camera to open — a picker launched into it aborts the app. Both gates
  // live in `canPhotographWall`.
  const cameraAvailable = useMemo(() => canPhotographWall(Platform.OS), []);

  const discardDraft = useDiscardSprayWallDraft();
  const discardDraftAsync = discardDraft.mutateAsync;
  const resetWall = useResetSprayWall();
  const resetWallAsync = resetWall.mutateAsync;

  /**
   * The initial board row, kept for creation analytics.
   *
   * A ref and not machine state because it is a PAYLOAD rather than an identity:
   * the machine holds which wall this is (and must, so a retry cannot mint a
   * second one), while this is the board object to hand to the bind. It is
   * filled either by `createSprayWall` or, on a resumed wall, by the list the
   * resume check already fetched.
   */
  const boardRef = useRef<UserBoard | null>(null);
  /**
   * Who owns that wall, for the one control that is its owner's alone: the
   * training switch. State where the board is a ref, because this is rendered
   * from. A wall this run created and a reset's clone are the viewer's by
   * construction; a targeted open only promises edit access, so a gym admin
   * finishing somebody's wall is not shown a switch the server would refuse.
   */
  const [wallOwnerId, setWallOwnerId] = useState<string | null>(null);
  const keepBoard = useCallback((board: UserBoard) => {
    boardRef.current = board;
    setWallOwnerId(board.ownerId);
  }, []);
  const viewerUserId = useViewerUserId();
  const viewerOwnsWall = state.wall != null && viewerOwnsSprayWall({ ownerId: wallOwnerId }, viewerUserId);

  /**
   * The details step's answers, read when the climber pressed Save — or null
   * when this run never saved them (a reset, which has no details step).
   *
   * The analytics payload is told explicitly rather than left to read the
   * builder: on a reset the builder still holds its constructor defaults, which
   * look exactly like real answers (40 degrees, no gym, private). See
   * `wall-created-event.ts`.
   */
  const detailsMetaRef = useRef<WallCreatedMeta | null>(null);
  /**
   * The wall was picked back up from an earlier sitting (the resume prompt, a
   * targeted open), as opposed to created in this run. Telemetry only.
   */
  const resumedHereRef = useRef(false);

  /**
   * Take the details step's prefill from the wall as the server holds it. Not
   * on a reset: the clone's visibility is the old wall's audience, which its
   * publish may narrow, and an after-publish write of the prefill would undo
   * that.
   */
  const hydrateBuilder = builder.hydrate;
  const hydrateDetails = useCallback(
    (wall: Parameters<typeof detailsSeedFromWall>[0]) => {
      if (isReset) {
        return;
      }
      hydrateBuilder(detailsSeedFromWall(wall));
    },
    [isReset, hydrateBuilder],
  );

  // A board the climber just built is theirs by construction, so `isLocalOnly`
  // skips the follow-and-download pass; `rethrow` keeps the failure in this
  // screen's own inline error, because the toast overlay draws behind this modal
  // route; the publish tap already buzzed.
  const finish = useActivateBoard({
    // A reset's replacement is never a first board.
    source: isReset ? undefined : source,
    returnTo,
    navigate: LEAVE_AFTER_BIND,
    isLocalOnly: true,
    writeFailure: 'rethrow',
    haptic: false,
  });

  /**
   * Out of the flow, back onto the tab the Boards modal was opened from. The
   * first road, taken once the bind has landed: a POP_TO onto the tab, which
   * is what every other board picker does (`useActivateBoard`).
   */
  const leaveToReturnTo = useCallback(() => {
    try {
      router.dismissTo(returnTo);
    } catch (error) {
      reportError(error);
    }
  }, [router, returnTo]);

  /**
   * The second road, for when the first did not land and for the `done`
   * step's own button. Re-sending the same `dismissTo` would fail the same way
   * — a POP_TO to a tab that is not in the history, say — so this closes the
   * Boards modal itself: `navigation` is the boards stack, and its parent is
   * the root stack the modal sits on. A modal with nothing under it (a cold
   * deep link) has nowhere to go back to, and only then is it replaced with
   * the tab; replacing while the tabs ARE underneath would stack a second tab
   * tree over them. At `done` the leave guard lets either straight through
   * (`leaveDecision`).
   */
  const closeBoardsModal = useCallback(() => {
    try {
      const rootNavigation = navigation.getParent();
      if (rootNavigation?.canGoBack()) {
        rootNavigation.goBack();
        return;
      }
      router.replace(returnTo);
    } catch (error) {
      reportError(error);
    }
  }, [navigation, router, returnTo]);

  /**
   * The bind attempt in flight. Aborted when a newer one starts and when the
   * screen unmounts: that clears its timers, and it is what stops a late answer
   * from a run that already gave up from starting a bind or navigating.
   */
  const bindControllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => bindControllerRef.current?.abort(), []);

  // The photo tile: as wide as the column allows up to 520 pt, 4:3 while empty.
  const columnWidth = formColumnCapped ? Math.min(SPRAY_FORM_MAX_WIDTH, windowWidth) : windowWidth;
  const previewWidth = Math.max(0, Math.min(MAX_PREVIEW_WIDTH, columnWidth - spacing[4] * 2));

  // ============================================
  // Step 0 — is there a wall to pick up?
  // ============================================

  // Only while the flow is actually asking — behind the photo step, which shows
  // from the first frame. Once it has an answer the query is dead weight, and
  // refetching it mid-flow could offer to resume the very wall this run just
  // created. A reset never asks: `resetSprayWall` hands back the clone to work
  // on. A targeted open never asks either: it already names the wall.
  const asksToResume = state.resumeCheck === 'pending' && resetOfWallUuid == null && !wallUuid;
  const mySprayWalls = useMySprayWalls({ enabled: asksToResume });
  // `refetch` comes out with the rest of the fields on purpose. React Query keeps
  // it stable for the query's life, where the RESULT object is a fresh reference
  // on every render — so a callback closing over the whole thing would be rebuilt
  // on every commit, including each one an upload progress tick causes.
  const { isFetching: wallsFetching, dataUpdatedAt, errorUpdatedAt, refetch: refetchMySprayWalls } = mySprayWalls;
  const walls = mySprayWalls.data;
  // Which of those walls are a reset's unfinished clone: those are finished from
  // their own reset, never offered as a new wall. From the fail-soft lifecycle
  // list, since the full wall payload no longer carries the reset fields; on a
  // backend without them this fails, nothing is filtered, and the check behaves
  // as it always did.
  const sprayWallLifecycle = useMySprayWallLifecycle({ enabled: asksToResume });
  const lifecycleSettled = !sprayWallLifecycle.isFetching;
  const lifecycleRows = sprayWallLifecycle.data;
  /**
   * When this screen opened.
   *
   * The list has to be FRESH, not merely present. React Query serves a cached
   * value while it refetches, so on a same-device reopen `isPending` is already
   * false and `data` is the list from BEFORE this device created a wall — empty.
   * Deciding on that latches the prompt away and lets the flow create a second
   * wall beside the first, which is the orphan this check exists to prevent. So
   * the answer is only read once a fetch that STARTED after this mount has
   * settled.
   */
  const mountedAtRef = useRef(Date.now());
  const settledAt = Math.max(dataUpdatedAt, errorUpdatedAt);
  const wallsSettled = !wallsFetching && settledAt > mountedAtRef.current;
  // The prompt is a one-shot: an Alert that re-presented on a re-render would
  // stack copies of itself over the screen.
  const resumeAskedRef = useRef(false);

  const [resumeError, setResumeError] = useState<string | null>(null);
  // A reset refusal that "Try again" cannot fix (owner only, archived, …).
  const [resumeErrorIsFinal, setResumeErrorIsFinal] = useState(false);
  // For answers that land after the screen has gone: no alert over whatever the
  // climber moved on to, and no state update on an unmounted screen.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // One reset request at a time: two fast "Try again" taps must not send two
  // `resetSprayWall` calls or stack two prompts.
  const resetInFlightRef = useRef(false);

  // A targeted open (progress row, notification) whose wall or draft has gone:
  // asking again cannot bring it back, so only Back is offered.
  const showTargetUnavailable = useCallback(() => {
    setResumeError(t('sprayImport.unavailable'));
    setResumeErrorIsFinal(true);
  }, [t]);

  const decideResume = useCallback(
    async (
      resumable: NonNullable<ReturnType<typeof findResumableWall>>,
      choice: 'resume' | 'startOver',
      loaded?: NonNullable<Awaited<ReturnType<typeof fetchSprayWallVersions>>>,
    ) => {
      // The list carries no version history, so the draft — and whether it has a
      // photo — takes one more round trip. A FAILURE here is not "no draft":
      // treating it as one sends the climber to the photo step, where
      // `createSprayWallVersion` then refuses every upload forever because the
      // draft it could not see is still open. So it surfaces and offers a retry.
      const full = loaded ?? (await fetchSprayWallVersions(resumable.uuid).catch(() => null));
      if (!full) {
        setResumeError(t('sprayWizard.resume.checkFailed'));
        resumeAskedRef.current = false;
        return;
      }
      if (wallUuid && (!full.viewerCanEdit || full.uuid !== wallUuid)) {
        showTargetUnavailable();
        return;
      }
      if (wallUuid && full.currentVersion) {
        await finish(full.board);
        return;
      }
      if (
        versionId &&
        !full.versions?.some((version) => version.id === versionId && version.status.toLowerCase() === 'draft')
      ) {
        showTargetUnavailable();
        return;
      }
      if (full.board) {
        keepBoard(full.board);
      }

      if (choice === 'startOver') {
        const plan = startOverPlan(resumable, full.versions ?? []);
        try {
          await discardDraftAsync({
            versionId: plan.discardVersionId,
            wallUuid: plan.deleteWallUuid,
            layoutId: full.layoutId,
          });
        } catch (error) {
          // Best-effort, deliberately. A start-over that cannot reach the server
          // must still let the climber build their wall; the stray row is what
          // the SW-17 cleanup job is for.
          reportError(error);
        }
        dispatch({ type: 'RESUME_DECLINED' });
        return;
      }

      // Every run but a reset passes the details step, a resumed one too, so
      // it opens on what the wall already holds.
      hydrateDetails(full);
      resumedHereRef.current = true;
      const target = resumeTargetFor(resumable, full.versions ?? []);
      if (target.at === 'review') {
        // A photo picked behind the check is not the draft's, and the machine
        // drops it; the file goes with it.
        const dropped = stateRef.current.photo;
        dispatch({ type: 'RESUMED_AT_REVIEW', draft: target.draft, savedHoldCount: target.savedHoldCount });
        if (dropped) {
          discardPickedPhoto(dropped);
        }
        if (target.savedHoldCount === 0) {
          dispatch({ type: 'DETECTION_STARTED' });
        }
      } else {
        dispatch({ type: 'RESUMED_AT_PHOTO', wall: target.wall });
      }
    },
    [discardDraftAsync, t, wallUuid, versionId, finish, showTargetUnavailable, hydrateDetails, keepBoard],
  );

  /** The prompt's answer, with the photo controls held until it has been acted on. */
  const answerResume = useCallback(
    async (resumable: NonNullable<ReturnType<typeof findResumableWall>>, choice: 'resume' | 'startOver') => {
      setResumeDeciding(true);
      try {
        await decideResume(resumable, choice);
      } finally {
        if (mountedRef.current) {
          setResumeDeciding(false);
        }
      }
    },
    [decideResume],
  );

  const [targetAttempt, setTargetAttempt] = useState(0);
  useEffect(() => {
    if (resetOfWallUuid != null || !wallUuid || state.step !== 'resuming') {
      return;
    }
    let cancelled = false;
    void fetchSprayWallVersions(wallUuid)
      .then(async (target) => {
        if (cancelled) {
          return;
        }
        if (!target) {
          showTargetUnavailable();
          return;
        }
        await decideResume(target, 'resume', target);
      })
      .catch(() => {
        if (!cancelled) {
          setResumeError(t('sprayWizard.resume.checkFailed'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [resetOfWallUuid, wallUuid, state.step, targetAttempt, decideResume, showTargetUnavailable, t]);

  // Whether a photo picker is up right now, for the one answer below that lands
  // after an await: the prompt must never be presented over the picker.
  const pickerBusyRef = useRef(false);
  pickerBusyRef.current = pickerBusy;

  // The prompt waits while the picker is up (an Alert over it can be lost, or
  // land on the wrong screen), and while the climber is on the crop detour: it
  // is asked on the photo step itself, whose Next is waiting for this answer.
  const resumeCheckPending = state.resumeCheck === 'pending';
  const onPhotoStep = state.step === 'photo';
  useEffect(() => {
    if (resetOfWallUuid != null || wallUuid) {
      return;
    }
    if (!resumeCheckPending || !onPhotoStep || pickerBusy) {
      return;
    }
    if (!wallsSettled || !lifecycleSettled || resumeAskedRef.current) {
      return;
    }
    resumeAskedRef.current = true;

    // A failed list is not a reason to block: the worst case is one extra wall
    // against the cap, and refusing to let somebody add a wall because we could
    // not check for an old one is far worse.
    const cloneOf = new Map((lifecycleRows ?? []).map((row) => [row.uuid, row.resetOfWallUuid ?? null]));
    const resumable = walls
      ? findResumableWall(walls.map((wall) => ({ ...wall, resetOfWallUuid: cloneOf.get(wall.uuid) ?? null })))
      : null;
    if (!resumable) {
      dispatch({ type: 'RESUME_DECLINED' });
      return;
    }

    const askToResume = () =>
      Alert.alert(t('sprayWizard.resume.title'), t('sprayWizard.resume.body', { name: resumable.board.name }), [
        {
          text: t('sprayWizard.resume.startOver'),
          style: 'destructive',
          onPress: () => void answerResume(resumable, 'startOver'),
        },
        { text: t('sprayWizard.resume.pickUp'), onPress: () => void answerResume(resumable, 'resume') },
      ]);
    if (cloneOf.has(resumable.uuid)) {
      askToResume();
      return;
    }
    // The list did not answer for this wall (it failed, or predates it). A
    // reset's clone offered here would publish through the plain path, leaving
    // the wall it replaces unsettled, so ask about this one wall before offering
    // it. A read that fails too offers it, as the check always did.
    void fetchSprayWallResetSource(resumable.uuid).then((resetOf) => {
      if (!mountedRef.current) {
        return;
      }
      if (resetOf) {
        dispatch({ type: 'RESUME_DECLINED' });
        return;
      }
      // The picker opened, or the climber went into the crop, while the read
      // was out: ask again once they are back on the photo step with the
      // picker closed (the effect re-runs on both).
      if (pickerBusyRef.current || stateRef.current.step !== 'photo') {
        resumeAskedRef.current = false;
        return;
      }
      askToResume();
    });
  }, [
    resetOfWallUuid,
    wallUuid,
    resumeCheckPending,
    onPhotoStep,
    pickerBusy,
    wallsSettled,
    lifecycleSettled,
    lifecycleRows,
    walls,
    answerResume,
    t,
  ]);

  // ============================================
  // Step 0, for a reset — the clone to work on
  // ============================================

  /**
   * Get the reset's clone and rejoin it where it stands.
   *
   * `resetSprayWall` is idempotent: while a clone is unfinished it returns that
   * clone, so opening the reset again tomorrow lands on yesterday's photo. A
   * clone with a photo draft asks first, like any unfinished wall; "Start over"
   * deletes the CLONE (never the wall it replaces, which stays live) and starts
   * a fresh one.
   */
  const startReset = useCallback(async () => {
    if (resetOfWallUuid == null || resetInFlightRef.current) {
      return;
    }
    resetInFlightRef.current = true;
    setResumeError(null);
    setResumeErrorIsFinal(false);
    let fetched: CreatedSprayWall | null;
    try {
      const created = await resetWallAsync(resetOfWallUuid);
      keepBoard(created.board);
      fetched = await fetchSprayWallVersions(created.uuid);
    } catch (error) {
      resetInFlightRef.current = false;
      if (!mountedRef.current) {
        return;
      }
      // The latch stays set: only "Try again" asks the server once more, so a
      // refusal no retry can fix is never re-sent behind the climber's back.
      const refusal = sprayWallLifecycleRefusal(error);
      if (!refusal) {
        reportError(error);
      }
      setResumeErrorIsFinal(refusal != null && FINAL_RESET_REFUSALS.has(refusal));
      setResumeError(refusal ? sprayWallLifecycleMessage(refusal, t) : t('sprayWizard.reset.startFailed'));
      return;
    }
    resetInFlightRef.current = false;
    if (!mountedRef.current) {
      return;
    }
    if (!fetched) {
      setResumeError(t('sprayWizard.reset.startFailed'));
      return;
    }
    const clone = fetched;
    if (clone.board) {
      keepBoard(clone.board);
    }
    const versions = clone.versions ?? [];
    const target = resumeTargetFor(clone, versions);
    if (target.at === 'photo') {
      dispatch({ type: 'RESUMED_AT_PHOTO', wall: target.wall });
      return;
    }
    const pickUp = () => {
      if (!mountedRef.current) {
        return;
      }
      // A clone with a photo draft is one an earlier sitting started.
      resumedHereRef.current = true;
      dispatch({ type: 'RESUMED_AT_REVIEW', draft: target.draft, savedHoldCount: target.savedHoldCount });
      if (target.savedHoldCount === 0) {
        dispatch({ type: 'DETECTION_STARTED' });
      }
    };
    const startOver = async () => {
      const plan = startOverPlan(clone, versions);
      try {
        await discardDraftAsync({
          versionId: plan.discardVersionId,
          wallUuid: plan.deleteWallUuid,
          layoutId: clone.layoutId,
        });
      } catch (error) {
        // Best-effort, as for a new wall: the next reset call returns the clone
        // that survived, and the prompt comes back.
        reportError(error);
      }
      if (mountedRef.current) {
        void startResetRef.current();
      }
    };
    Alert.alert(t('sprayWizard.reset.resumeTitle'), t('sprayWizard.reset.resumeBody', { name: clone.board.name }), [
      { text: t('sprayWizard.resume.startOver'), style: 'destructive', onPress: () => void startOver() },
      { text: t('sprayWizard.resume.pickUp'), onPress: pickUp },
    ]);
  }, [resetOfWallUuid, resetWallAsync, discardDraftAsync, t, keepBoard]);
  const startResetRef = useRef(startReset);
  startResetRef.current = startReset;

  useEffect(() => {
    if (resetOfWallUuid == null || state.step !== 'resuming' || resumeAskedRef.current) {
      return;
    }
    resumeAskedRef.current = true;
    void startReset();
  }, [resetOfWallUuid, state.step, startReset]);

  /** Ask again after a version-history request (or, for a reset, the reset itself) failed. */
  const retryResume = useCallback(() => {
    setResumeError(null);
    if (resetOfWallUuid != null) {
      resumeAskedRef.current = true;
      void startReset();
      return;
    }
    resumeAskedRef.current = false;
    mountedAtRef.current = Date.now();
    if (wallUuid) {
      setTargetAttempt((attempt) => attempt + 1);
    } else {
      void refetchMySprayWalls();
    }
  }, [resetOfWallUuid, startReset, refetchMySprayWalls, wallUuid]);

  // ============================================
  // Step 2 — the photo
  // ============================================

  const pickPhoto = useCallback(
    async (source: 'library' | 'camera') => {
      if (photoControlsBusy || consentSavingNow()) {
        return;
      }
      setPickerBusy(true);
      hapticSelection();
      try {
        const result = source === 'camera' ? await pickWallPhotoFromCamera() : await pickWallPhotoFromLibrary();
        // Only the camera can be refused; the library picker needs no permission.
        if (result.outcome === 'denied') {
          showToast(t('sprayWizard.photo.cameraDenied'), 'warning');
          return;
        }
        if (result.outcome === 'cancelled') {
          return;
        }
        trackSprayEvent(sprayWallPhotoPicked(source));
        dispatch({ type: 'PHOTO_PICKED', photo: { ...result.photo, source } });
      } catch (error) {
        reportError(error);
        showToast(t('sprayWizard.photo.failed'), 'error');
      } finally {
        setPickerBusy(false);
      }
    },
    [photoControlsBusy, consentSavingNow, showToast, t],
  );

  /** The empty tile's tap: the camera where this binary and phone have one, the library otherwise. */
  const pickFromTile = useCallback(
    () => void pickPhoto(cameraAvailable ? 'camera' : 'library'),
    [pickPhoto, cameraAvailable],
  );

  // ============================================
  // Step 2, detour — crop or rotate
  // ============================================

  // The last render failed. Local rather than machine state: it is copy on the
  // crop step, and the machine's own answer to a failure is to stay put.
  const [adjustFailed, setAdjustFailed] = useState(false);

  const openAdjust = useCallback(() => {
    // The crop takes over the photo step's body, the training switch with it.
    if (consentSavingNow()) {
      return;
    }
    setAdjustFailed(false);
    dispatch({ type: 'ADJUST_OPENED' });
  }, [consentSavingNow]);

  const applyPhotoEdit = useCallback(
    async (edit: WallPhotoEdit) => {
      const photo = state.photo;
      if (!photo || state.photoProcessing) {
        return;
      }
      setAdjustFailed(false);
      // Done with nothing changed is Cancel: re-rendering the same file would
      // clear corners the climber has no reason to mark again.
      if (editsEqual(photo.edit, edit)) {
        dispatch({ type: 'BACK' });
        return;
      }
      dispatch({ type: 'PHOTO_PROCESSING_STARTED' });
      try {
        const rendered = await renderWallPhotoEdit(photo, edit);
        dispatch({
          type: 'PHOTO_ADJUSTED',
          photo: { ...photo, ...rendered, edit: isIdentityEdit(edit) ? null : edit },
        });
        // The edit this one replaced is nobody's now. Never the base, which
        // the next re-edit starts from, nor the picker's original.
        if (photo.uri !== photo.base.uri && photo.uri !== rendered.uri) {
          discardLocalPhoto(photo.uri);
        }
      } catch (error) {
        reportError(error);
        setAdjustFailed(true);
        dispatch({ type: 'PHOTO_PROCESSING_FAILED' });
      }
    },
    [state.photo, state.photoProcessing],
  );

  // ============================================
  // Steps 4 and 5 — upload, then suggest
  // ============================================

  const runDetection = useCallback(() => dispatch({ type: 'DETECTION_STARTED' }), []);
  const detectionCompleted = useCallback((candidates: SprayHoldCandidate[]) => {
    dispatch({ type: 'DETECTION_FINISHED', candidates });
  }, []);
  const useManualEditor = useCallback(() => dispatch({ type: 'DETECTION_UNAVAILABLE' }), []);

  const runUpload = useCallback(async () => {
    const photo = state.photo;
    if (!photo || state.upload.running) {
      return;
    }
    // A wall that already has a draft has already had a photo adopted onto it,
    // and `createSprayWallVersion` refuses a second while one is open. Re-running
    // the upload from here would spend the photo and then fail on a rule the
    // climber cannot see; the way on from a draft is detection, not upload.
    if (state.draft) {
      return;
    }
    // Only needed when there is no wall yet. The climber has not seen the
    // details step, so this is the builder as it opened: the default name, 40°,
    // private and the location hidden. The details step edits it afterwards.
    const input = state.wall ? null : builder.buildCreateInput();
    if (!state.wall && !input) {
      return;
    }

    dispatch({ type: 'UPLOAD_STARTED' });
    const startedAt = Date.now();
    const attempt = state.upload.attempts + 1;
    try {
      // The wall first: the upload handler authorises the photo against a wall
      // the caller owns, so there is no order in which the photo could go first.
      let wall: CreatedWall | null = state.wall;
      // A retry against a wall that already exists has to ask what happened last
      // time. `createSprayWallVersion` can COMMIT and still lose its response —
      // the client then believes no draft exists, re-uploads, and is refused by
      // the one-open-draft rule on every attempt from then on. Adopting the
      // draft that is already there costs one query and ends that loop; it also
      // spares the private bucket a second copy of the same photo.
      if (wall && state.upload.attempts > 0) {
        // `createSprayWallVersion` can commit and still lose its response, so a
        // retry asks what the wall really has before spending the photo again.
        // `planUploadRetry` owns all three answers, including the one that took a
        // review to find: a read that FAILED is not "there is no draft".
        const existing = await fetchSprayWallVersions(wall.wallUuid).catch(() => null);
        const plan = planUploadRetry(existing, state.upload.attempts);
        if (plan.action === 'blocked') {
          dispatch({ type: 'UPLOAD_FAILED', message: t('sprayWizard.upload.checkFailed') });
          return;
        }
        if (plan.action === 'adopt') {
          // Straight to the editor, with no second detector pass: the photo was
          // already adopted, and the candidates from the first attempt are gone.
          dispatch({ type: 'RESUMED_AT_REVIEW', draft: plan.draft, savedHoldCount: plan.savedHoldCount });
          if (plan.savedHoldCount === 0) {
            runDetection();
          }
          return;
        }
      }
      if (!wall) {
        // `input` is non-null here — the guard above returns when both are.
        const created = await createWallAsync(input!);
        wall = { wallUuid: created.uuid, layoutId: created.layoutId, viewerCanEdit: created.viewerCanEdit };
        keepBoard(created.board);
        // Recorded BEFORE the upload, so a failure here still leaves the flow
        // pointing at the wall that exists rather than minting another on retry.
        dispatch({ type: 'WALL_CREATED', wall });
        // What the server now holds is what the details step diffs against, so
        // a Save that changes nothing sends nothing.
        hydrateDetails(created);
      }

      const uploaded = await uploadSprayWallPhoto({
        wallUuid: wall.wallUuid,
        uri: photo.uri,
        onProgress: (progress) => dispatch({ type: 'UPLOAD_PROGRESS', progress }),
      });
      trackSprayEvent(
        sprayWallUploadFinished({
          outcome: 'ok',
          durationMs: Date.now() - startedAt,
          determinate: uploaded.determinate,
          attempt,
          cropped: editCrops(photo.edit),
          rotated: editRotates(photo.edit),
        }),
      );

      const stored = { width: uploaded.width, height: uploaded.height };
      // The anchors were tapped on the LOCAL file. The stored object is the
      // server's own re-encode of it, so the quad is carried across by the same
      // ratio the candidates are.
      const anchors = state.anchors
        ? state.anchors.map((point) => rescalePoint(point, { width: photo.width, height: photo.height }, stored))
        : null;

      const version = await createVersionAsync({ wallUuid: wall.wallUuid, photoId: uploaded.photoId, anchors });
      const draft: CreatedWallDraft = { ...wall, versionId: version.id, versionNumber: version.number };
      dispatch({ type: 'DRAFT_CREATED', draft });
      runDetection();
    } catch (error) {
      reportError(error);
      trackSprayEvent(
        sprayWallUploadFinished({
          outcome: 'failed',
          durationMs: Date.now() - startedAt,
          determinate: false,
          attempt,
          cropped: editCrops(photo.edit),
          rotated: editRotates(photo.edit),
        }),
      );
      // Classified now, at failure time, and stored with the message: a server
      // refusal (the wall cap) keeps its own words however connectivity moves
      // afterwards, and only a request that never got an answer is blamed on
      // the network (#5960).
      const notice = classifySprayUploadFailure(error, getConnectivitySnapshot().reason);
      dispatch({
        type: 'UPLOAD_FAILED',
        message: notice ? uploadNoticeMessage(notice) : capOrServerMessage(error, t('sprayWizard.upload.failed')),
        // A cap refusal says the same thing however often it is asked, so the
        // step offers no "Try again" for it.
        final: !notice && sprayCapFromErrorCode(extractGraphqlCode(error)) != null,
      });
    }
  }, [
    state.photo,
    state.anchors,
    state.wall,
    state.draft,
    state.upload.running,
    state.upload.attempts,
    builder,
    createWallAsync,
    createVersionAsync,
    runDetection,
    capOrServerMessage,
    uploadNoticeMessage,
    hydrateDetails,
    t,
    keepBoard,
  ]);

  /**
   * What "Try again" does on the upload step.
   *
   * Two different failures land on the same screen. Without a draft the photo
   * never reached a version, so the upload is retried. WITH one the photo did
   * land — only the suggestion pass failed — and the way on is the editor.
   */
  const retryUpload = useCallback(() => {
    if (state.draft) {
      dispatch({ type: 'DETECTION_UNAVAILABLE' });
      return;
    }
    void runUpload();
  }, [state.draft, runUpload]);

  // Entering the upload step with nothing in flight and no error to acknowledge
  // starts it. An effect rather than a call from the corners' Next, so that
  // every way in (moved rings or untouched ones) behaves identically.
  useEffect(() => {
    if (state.step !== 'upload') {
      return;
    }
    if (state.upload.running || state.upload.error || state.upload.attempts > 0) {
      return;
    }
    void runUpload();
  }, [state.step, state.upload.running, state.upload.error, state.upload.attempts, runUpload]);

  // The editor reads the draft the moment detection hands over. Starting that
  // read while the detector runs means it usually opens with its wall in hand.
  const detectDraft = state.step === 'detect' ? state.draft : null;
  useEffect(() => {
    if (!detectDraft) {
      return;
    }
    void prefetchSprayWallDraft(
      queryClient,
      detectDraft.layoutId,
      detectDraft.wallUuid,
      detectDraft.versionNumber,
      detectDraft.versionId,
    );
  }, [detectDraft, queryClient]);

  // ============================================
  // Step 6 — name it (prefilled), then publish
  // ============================================

  /**
   * Save the details step: ONE `updateSprayWall` with only what changed since
   * the server last answered, or no call at all when nothing did. Either way
   * the publish follows by itself (`DETAILS_SAVED` lands on `publish`).
   *
   * A failure stays on the step with the fields as typed, so Save sends the
   * same diff again. A save that lands re-hydrates from the server's ANSWER,
   * which may differ from what was sent (a visibility policy can clamp it), so
   * the publish's repair write and the funnel follow what the server holds.
   */
  const saveDetails = useCallback(async () => {
    const { wall } = state;
    if (state.step !== 'details' || state.details.saving || !wall || !builder.canCreate) {
      return;
    }
    hapticSelection();
    const update = builder.buildDetailsUpdate();
    if (!update) {
      // Nothing to send: the fields ARE what the server holds.
      detailsMetaRef.current = {
        angle: builder.angle,
        hasLocationName: builder.locationName.trim().length > 0,
        hasCoords: builder.coords != null,
        gymUuid: builder.selectedGym?.uuid ?? null,
      };
      dispatch({ type: 'DETAILS_SAVED' });
      return;
    }
    dispatch({ type: 'DETAILS_SAVE_STARTED' });
    AccessibilityInfo.announceForAccessibility(t('sprayWizard.details.saving'));
    try {
      const saved = await updateDetailsAsync({ uuid: wall.wallUuid, ...update });
      if (!mountedRef.current) {
        return;
      }
      boardRef.current = saved.board;
      hydrateDetails(saved);
      // What the funnel reports: the wall as the server answered.
      const answered = saved.board;
      detailsMetaRef.current = {
        angle: answered.angle,
        hasLocationName: (answered.locationName ?? '').trim().length > 0,
        hasCoords: answered.latitude != null && answered.longitude != null,
        gymUuid: answered.gymUuid ?? null,
      };
      dispatch({ type: 'DETAILS_SAVED' });
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      // Sharing a wall is the owner's alone, as on Edit board; everything else
      // (a gym the climber may not link to, the cap, a lifecycle refusal) is
      // said in the server's words or ours, never as a blanket failure.
      const message = isSprayWallVisibilityOwnerOnlyError(error)
        ? t('mobile.sprayVisibility.ownerOnlyError')
        : capOrServerMessage(error, t('sprayWizard.details.saveFailed'));
      if (!isSprayWallVisibilityOwnerOnlyError(error)) {
        reportError(error);
      }
      dispatch({ type: 'DETAILS_SAVE_FAILED', message });
      // `accessibilityLiveRegion` is Android-only; VoiceOver needs telling.
      AccessibilityInfo.announceForAccessibility(message);
    }
  }, [state, builder, updateDetailsAsync, hydrateDetails, capOrServerMessage, t]);

  // ============================================
  // Step 7 — publish, bind, leave
  // ============================================

  const publish = useCallback(async () => {
    const { draft, wall, published } = state;
    const board = boardRef.current;
    if (!draft || !wall || state.publish.running) {
      return;
    }
    bindControllerRef.current?.abort();
    const bindController = new AbortController();
    bindControllerRef.current = bindController;
    dispatch({ type: 'PUBLISH_STARTED' });
    hapticSelection();
    // The look step just saved; this is the next thing that happens, and the
    // spinner's own live region only speaks on Android.
    AccessibilityInfo.announceForAccessibility(t('sprayWizard.publish.working'));
    try {
      // Skipped once the version is already published. Publishing and binding
      // the wall as the active board are two writes behind one button, and
      // `publishSprayWallVersion` refuses a version that has already landed — so
      // a retry that re-ran both would turn a failed bind into a dead end.
      // The visibility on the details step. The server already holds it (the
      // details Save parks it on an unpublished wall, and the publish applies
      // it); the write below re-states it, idempotently, for a backend that
      // predates that. Null on a reset, whose builder is never hydrated: its
      // publish gives it the old wall's audience. Read up here because the
      // analytics payload needs it too — it is what the wall is ABOUT to be.
      const visibility = builder.pendingVisibility();

      if (!published) {
        await publishVersionAsync(draft.versionId);
        // Latched before anything else can throw: past this point a failure
        // must retry the bind, never the publish the server would now refuse.
        dispatch({ type: 'PUBLISHED' });
        // This publish archived the wall the reset replaces. Say so on this
        // device now, rather than when its registration next revalidates.
        if (resetOfWallUuid != null) {
          settleArchivedSprayWall(queryClient, resetOfWallUuid, draft.wallUuid);
        }
        // Built from the wall itself where it can be, and from the details
        // step's answers as they were SAVED: a reset never shows that step, so
        // its builder holds constructor defaults that would bias this funnel.
        // `wall-created-event.ts` carries the whole rule. Once per wall, here
        // and nowhere else; and caught, so a builder that throws costs the
        // event rather than the bind.
        try {
          track(
            SHARED_EVENTS.BoardCreated,
            wallCreatedEventProperties({
              layoutId: wall.layoutId,
              board,
              meta: detailsMetaRef.current,
              pendingVisibility: visibility,
              isReset: resetOfWallUuid != null,
              // Said outright: every run but a reset now has `meta`, so it no
              // longer tells a resumed run from a fresh one, and a reset that
              // built its clone in this run is not a resumed one either.
              resumed: resumedHereRef.current,
            }),
          );
        } catch (error) {
          reportError(error);
        }
      } else {
        // A retry: the re-bind runs on `done`, exactly like the first.
        dispatch({ type: 'PUBLISHED' });
      }

      await runPostPublishBind({
        // Register the PUBLISHED generation right now. SW-07's revalidation
        // window would get there eventually, but the device that published
        // already knows the version moved — and until it re-registers, every
        // spray cache key still names the draft the climber was editing. Not
        // waited on: it is a cache invalidation, and a live subscriber's
        // refetch can pause under `offlineFirst` for as long as the app thinks
        // it is offline.
        refresh: () => invalidateSprayWallRenderData(queryClient, draft.wallUuid, draft.layoutId),
        // Idempotent, and after the latch above, so a retry of a failed bind
        // re-applies it rather than re-publishing.
        updateVisibility: visibility ? () => updateVisibilityAsync({ uuid: draft.wallUuid, ...visibility }) : null,
        // Fetch the published visibility before persisting the active board.
        // A failed read leaves the published latch set, so retry only binds.
        activate: (hooks) => activatePublishedSprayWall(queryClient, draft.wallUuid, finish, hooks),
        navigate: leaveToReturnTo,
        fallbackNavigate: closeBoardsModal,
        signal: bindController.signal,
      });
    } catch (error) {
      // Unmounted, or superseded by a newer attempt: nobody is left to tell.
      if (bindController.signal.aborted) {
        return;
      }
      if (error instanceof PostPublishStalledError) {
        // Already reported, with its stage, by the run that called it.
        dispatch({ type: 'PUBLISH_FAILED', message: t('sprayWizard.publish.stalled') });
        return;
      }
      reportError(error);
      dispatch({ type: 'PUBLISH_FAILED', message: capOrServerMessage(error, t('sprayWizard.publish.failed')) });
    }
  }, [
    state,
    publishVersionAsync,
    updateVisibilityAsync,
    queryClient,
    builder,
    finish,
    leaveToReturnTo,
    closeBoardsModal,
    resetOfWallUuid,
    t,
  ]);

  /**
   * The `done` step's own way out, offered once the bind has had long enough
   * that something is wrong. The wall is published and in Your boards whatever
   * happens next, so leaving here loses nothing; a bind not yet started is
   * dropped with the screen (`bindControllerRef`) rather than flipping the
   * active board later under whatever the climber has moved on to. It takes
   * the second road out, because the first may be the one that did not land.
   */
  const [doneExitOffered, setDoneExitOffered] = useState(false);
  useEffect(() => {
    // Not reset when the step moves on: a retry that lands back here after a
    // failed bind offers the way out straight away, which is right for a
    // climber who has already waited once.
    if (state.step !== 'done') {
      return;
    }
    const timer = setTimeout(() => setDoneExitOffered(true), DONE_EXIT_OFFER_MS);
    return () => clearTimeout(timer);
  }, [state.step]);
  const leaveFromDone = useCallback(() => {
    addErrorBreadcrumb({ category: 'spray-wall.bind', message: 'done_exit_tapped', level: 'info' });
    closeBoardsModal();
  }, [closeBoardsModal]);

  /**
   * Publish runs by itself the moment the details step saves (a reset's look
   * step confirms) — its button is the last one, and a further screen asking to
   * publish again would be the three-commit flow this replaced. Once per draft:
   * a failure stays on the publish step with its error and Retry, and never
   * re-fires on its own.
   */
  const autoPublishedVersionRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.step !== 'publish' || !state.draft) {
      return;
    }
    if (state.publish.running || state.publish.error) {
      return;
    }
    if (autoPublishedVersionRef.current === state.draft.versionId) {
      return;
    }
    autoPublishedVersionRef.current = state.draft.versionId;
    void publish();
  }, [state.step, state.draft, state.publish.running, state.publish.error, publish]);

  /**
   * What only the editor knows about leaving: whether it holds decisions it has
   * not written (`onDirtyChange`), and whether its commit is in flight or its
   * publish moment is playing (`onHandoverChange`). Refs: nothing renders on
   * them, and every way out reads them at the moment it is taken.
   */
  const editorDirtyRef = useRef(false);
  const editorPersistenceRef = useRef<SprayHoldPersistence | null>(null);
  const onEditorPersistenceReady = useCallback((persistence: SprayHoldPersistence | null) => {
    editorPersistenceRef.current = persistence;
  }, []);
  const editorHandingOverRef = useRef(false);
  const onEditorDirtyChange = useCallback((dirty: boolean) => {
    editorDirtyRef.current = dirty;
  }, []);
  const onEditorHandoverChange = useCallback((handingOver: boolean) => {
    editorHandingOverRef.current = handingOver;
  }, []);
  const readEditorLeaveState = useCallback(
    (): EditorLeaveState => ({ dirty: editorDirtyRef.current, handingOver: editorHandingOverRef.current }),
    [],
  );

  /**
   * Ask, then run `onConfirm` — or run it straight away when there is nothing to
   * ask about, or drop it when the editor is mid-hand-over (`leaveDecision`).
   *
   * The dialog's Leave re-checks the flow when it is pressed, not when it was
   * shown: a publish that started under the dialog must not be popped by an
   * answer given before it began.
   */
  const confirmLeave = useCallback(
    (onConfirm: () => void) => {
      if (state.step === 'review' && editorPersistenceRef.current) {
        if (editorHandingOverRef.current || consentSavingNow()) {
          return;
        }
        if (editorPersistenceRef.current.recoveryPending) {
          onConfirm();
          return;
        }
        const checkpoint = leaveCheckpoint(state);
        void editorPersistenceRef.current
          .flush()
          .then(() => {
            if (leaveStillApplies(checkpoint, stateRef.current, readEditorLeaveState())) {
              onConfirm();
            }
          })
          .catch(() =>
            confirmDiscardSprayEdits(
              true,
              () => {
                if (leaveStillApplies(checkpoint, stateRef.current, readEditorLeaveState())) {
                  onConfirm();
                }
              },
              {
                title: t('sprayEditor.draft.leaveTitle'),
                message: t('sprayEditor.draft.leaveBody'),
                keep: t('sprayWizard.leave.stay'),
                discard: t('sprayEditor.draft.leaveAnyway'),
              },
            ),
          );
        return;
      }
      const decision = leaveDecision(state, readEditorLeaveState(), consentSavingNow());
      if (decision === 'block') {
        return;
      }
      if (decision === 'leave') {
        onConfirm();
        return;
      }
      const askedAt = leaveCheckpoint(state);
      const confirmed = () => {
        if (!leaveStillApplies(askedAt, stateRef.current, readEditorLeaveState())) {
          return;
        }
        onConfirm();
      };
      if (decision === 'confirmDiscard') {
        // Unwritten hold changes: the wall is kept, the changes are not, and the
        // dialog says exactly that.
        confirmDiscardSprayEdits(true, confirmed, {
          title: t('sprayWizard.leave.unsavedTitle'),
          message: t('sprayWizard.leave.unsavedBody'),
          keep: t('sprayWizard.leave.stay'),
          discard: t('sprayWizard.leave.discard'),
        });
        return;
      }
      Alert.alert(t('sprayWizard.leave.title'), t('sprayWizard.leave.body'), [
        { text: t('sprayWizard.leave.stay'), style: 'cancel' },
        { text: t('sprayWizard.leave.go'), onPress: confirmed },
      ]);
    },
    [state, t, readEditorLeaveState, consentSavingNow],
  );

  // Native dismissal is held while the existing decision and stale-answer
  // checks run. Always registered: editor dirtiness changes through refs.
  useSprayWizardLeaveGuard(confirmLeave);

  const goBack = useCallback(() => {
    if (isBusy(state) || consentSavingNow()) {
      return;
    }
    // The photo step is the first, and `review`, `background` and `publish`
    // have no step behind them — the draft is on the server by then — so back
    // means leaving, which keeps the draft.
    if (backLeavesFlow(state)) {
      router.back();
      return;
    }
    dispatch({ type: 'BACK' });
  }, [state, router, consentSavingNow]);

  const candidateCount = state.detection.candidates.length;
  const onHoldsCommitted = useCallback(
    ({ written, removed, holdCount }: SprayHoldSaveSummary) => {
      // A resumed draft with nothing changed commits without writing; nothing
      // was reviewed, so nothing is reported.
      if (written > 0 || removed > 0) {
        trackSprayEvent(sprayHoldsReviewed({ holdCount: written, candidateCount, hadCandidates: candidateCount > 0 }));
      }
      editorDirtyRef.current = false;
      dispatch({ type: 'REVIEW_COMMITTED', holdCount });
    },
    [candidateCount],
  );

  const onBackgroundConfirmed = useCallback(() => dispatch({ type: 'BACKGROUND_CONFIRMED' }), []);
  const onLookSaveStarted = useCallback(() => dispatch({ type: 'LOOK_SAVE_STARTED' }), []);
  const onLookSaveFailed = useCallback(() => dispatch({ type: 'LOOK_SAVE_FAILED' }), []);
  /**
   * The look the climber confirmed, per draft version, so that Back from the
   * details step reopens the look step as they left it rather than on the
   * defaults. A ref: it is read when the look step mounts, and nothing renders
   * on it changing.
   */
  const lookChoiceRef = useRef<{ versionId: string; choice: SprayLookChoice } | null>(null);
  const confirmedVersionId = state.draft?.versionId ?? null;
  const onLookConfirmed = useCallback(
    (choice: SprayLookChoice) => {
      if (confirmedVersionId) {
        lookChoiceRef.current = { versionId: confirmedVersionId, choice };
      }
      dispatch({ type: 'LOOK_CONFIRMED' });
    },
    [confirmedVersionId],
  );

  const retryDetection = useCallback(() => dispatch({ type: 'DETECTION_STARTED' }), []);
  const reviewNotice = useMemo(
    () => reviewNoticeFor(state.detection.outcome, t, retryDetection),
    [state.detection.outcome, t, retryDetection],
  );

  // The rings sweep in only when a scan has just found some. A resumed draft's
  // stored holds, or an empty or failed scan, open without the show.
  const revealRings = state.detection.outcome === 'done' && state.detection.candidates.length > 0;

  // ============================================
  // The header: a way back or out, and the step's forward action
  // ============================================

  // The X the layout draws, with the same leave guard behind it: it goes back
  // through the history, which `useSprayWizardLeaveGuard` intercepts.
  const exitFlow = useCallback(() => {
    if (consentSavingNow()) {
      return;
    }
    exitSprayWizard(router, returnTo);
  }, [consentSavingNow, router, returnTo]);

  // Editing and look steps draw their own header actions. The crop detour owns its edit, so
  // it sets Cancel and Done itself; the editor and the look step set their own
  // trailing confirm. The wizard leaves those slots alone.
  const childOwnsHeader = state.step === 'adjust' && state.photo != null;
  const childOwnsTrailing =
    (state.step === 'review' || state.step === 'background' || state.step === 'look') && state.draft != null;

  // A back chevron where Back steps back inside the flow, an X where it would
  // leave (the photo step, which is the first, and the persisted steps except
  // the hold-look and details steps, which step back to the choice before).
  // Passed on every step: the header keeps whatever was set last.
  const backStaysInFlow = stepsBackInFlow(state) && state.step !== 'adjust';
  // While a request runs, Back does nothing (`goBack` refuses), so the chevron
  // says so. With the chevron leading there is no X: a German "Überspringen"
  // beside it would not fit at 375 pt. Leaving from those steps is a swipe down
  // through the same leave guard, or back to step 1's X.
  //
  // The X stays live through the machine's own requests: there, leaving is the
  // guard's question to ask. A training switch flip holds the X as well, since
  // it is over in seconds and its answer shows on this step.
  const resolveHeaderLeading = (): HeaderLeadingAction | null => {
    if (childOwnsHeader) {
      return null;
    }
    if (backStaysInFlow) {
      return {
        kind: 'back',
        onPress: goBack,
        disabled: busy,
        accessibilityLabel: t('sprayWizard.back'),
      };
    }
    return {
      kind: 'close',
      onPress: exitFlow,
      disabled: consentSaving,
    };
  };
  const headerLeading: HeaderLeadingAction | null = resolveHeaderLeading();

  const publishRunning = state.publish.running;
  const detailsSaving = state.details.saving;
  let headerTrailing: HeaderTrailingAction | null = null;
  if (state.step === 'photo') {
    // Waits for the resume check as well as a photo: going on would create a
    // second wall beside one the climber may be about to be offered back. The
    // check runs behind this step, so it is usually done before they are.
    const photoPicked = state.photo != null;
    const waitingForResume = state.resumeCheck === 'pending';
    headerTrailing = {
      kind: 'forward',
      label: t('sprayWizard.next'),
      onPress: () => {
        if (!consentSavingNow()) {
          dispatch({ type: 'PHOTO_CONFIRMED' });
        }
      },
      disabled: !photoPicked || waitingForResume || busy,
      loading: consentSaving || (photoPicked && waitingForResume && resumeError == null),
      prominent: true,
    };
  } else if (state.step === 'anchors' && state.photo) {
    // Next whether or not the rings moved: rings left where they started mean
    // "no corners", a valid answer, so only a refused quad shuts the gate.
    headerTrailing = {
      kind: 'forward',
      label: t('sprayWizard.next'),
      onPress: () => dispatch({ type: 'ANCHORS_DONE' }),
      disabled: state.anchorRejection != null,
      prominent: true,
    };
  } else if (state.step === 'upload' && state.upload.error && !state.upload.final) {
    headerTrailing = { kind: 'forward', label: t('sprayWizard.upload.retry'), onPress: retryUpload, prominent: true };
  } else if (state.step === 'details') {
    headerTrailing = {
      kind: 'confirm',
      label: t('sprayWizard.details.save'),
      onPress: () => void saveDetails(),
      loading: detailsSaving || publishRunning,
      disabled: !builder.canCreate || detailsSaving,
      prominent: true,
    };
  } else if (state.step === 'publish' && state.publish.error) {
    headerTrailing = {
      kind: 'forward',
      label: t('sprayWizard.publish.retry'),
      onPress: () => void publish(),
      loading: publishRunning,
      disabled: publishRunning,
      prominent: true,
    };
  } else if (state.step === 'done' && doneExitOffered) {
    headerTrailing = { kind: 'forward', label: t('sprayWizard.done.leave'), onPress: leaveFromDone, prominent: true };
  }

  useHeaderActions({
    leading: headerLeading,
    trailing: childOwnsTrailing ? null : headerTrailing,
  });

  // The hook never clears a slot, so a step with nothing on the right (the
  // upload running, the publish, the scan) clears the last step's action here.
  // Not on the steps whose own screen sets the right side.
  const clearHeaderRight = headerTrailing == null && !childOwnsHeader && !childOwnsTrailing;
  useLayoutEffect(() => {
    if (clearHeaderRight) {
      navigation.setOptions(ownHeaderRight(undefined));
    }
  }, [clearHeaderRight, navigation, state.step]);

  // The title on the first step (and while the resume check runs), and on the
  // details form, which is a settings-style page and is named in the bar the
  // way Settings pages are. Elsewhere the body's "Step N of M" says where the
  // climber is, and the bar's room goes to the actions.
  const showsTitle = state.step === 'resuming' || state.step === countedSteps[0];
  const screenTitle = resetOfWallUuid != null ? t('sprayWizard.reset.screenTitle') : t('sprayWizard.screenTitle');
  const detailsTitle = t('sprayWizard.details.title');
  const resolveBarTitle = () => {
    if (state.step === 'details') {
      return detailsTitle;
    }
    if (showsTitle) {
      return screenTitle;
    }
    return '' as const;
  };
  const barTitle = resolveBarTitle();
  useLayoutEffect(() => {
    navigation.setOptions({ title: barTitle });
  }, [navigation, barTitle]);

  // Android Back steps back inside the flow where the chevron would; anywhere
  // else it falls through to the stack, which the leave guard intercepts. Only
  // while this screen is focused, so a screen above it keeps its own Back.
  const hardwareBackRef = useRef<() => boolean>(() => false);
  // On the crop detour it is the header's Cancel (the same `goBack` the crop
  // step's Cancel calls), never a way out of the flow. A tap while busy is
  // swallowed: `goBack` refuses, and the stack must not pop either. A training
  // switch flip swallows it on the X's steps too, as it holds the X.
  hardwareBackRef.current = () => {
    if (consentSavingNow()) {
      return true;
    }
    if (!backStaysInFlow && state.step !== 'adjust') {
      return false;
    }
    goBack();
    return true;
  };
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => hardwareBackRef.current());
      return () => subscription.remove();
    }, []),
  );

  // ============================================
  // Render
  // ============================================

  // With the photo on this phone, the scan is a full-screen surface too: the
  // photo full-bleed where the editor will put it, so the rings land on the very
  // pixels the scan band was sweeping. A run resumed without the file keeps the
  // plain spinner inside the stepper below.
  if (state.step === 'detect' && state.draft && state.photo) {
    return (
      <SprayDetectionStep
        wallUuid={state.draft.wallUuid}
        versionId={state.draft.versionId}
        photo={state.photo}
        onComplete={detectionCompleted}
        onManual={useManualEditor}
      />
    );
  }

  // The editor is its own full-screen surface with its own floating bar and its
  // own Publish button. It gets the whole screen rather than being boxed into
  // the wizard's scroll view, which would put a second scroller around a
  // pinch-zoom board.
  if (state.step === 'review' && state.draft) {
    return (
      <SprayHoldEditorScreen
        wallUuid={state.draft.wallUuid}
        layoutId={state.draft.layoutId}
        versionId={state.draft.versionId}
        versionNumber={state.draft.versionNumber}
        viewerCanEdit={state.draft.viewerCanEdit}
        candidates={state.detection.candidates}
        revealOnMount={revealRings}
        primaryLabel={t('sprayWizard.next')}
        loadingPhoto={state.photo}
        notice={reviewNotice}
        onCommitted={onHoldsCommitted}
        onDirtyChange={onEditorDirtyChange}
        onPersistenceReady={onEditorPersistenceReady}
        showAddLaterHint
        onHandoverChange={onEditorHandoverChange}
      />
    );
  }

  // Both look choices share one mounted surface, so Back preserves the
  // background, hold style and dimming without writing either choice early.
  // Back from the details step remounts it, with the choice it confirmed.
  if ((state.step === 'background' || state.step === 'look') && state.draft) {
    const confirmedChoice =
      lookChoiceRef.current?.versionId === state.draft.versionId ? lookChoiceRef.current.choice : undefined;
    return (
      <SprayWallLookStep
        key={state.draft.versionId}
        draft={state.draft}
        phase={state.step}
        // "Save" where the look is the last step (a reset), "Next" where the
        // details step follows.
        forwardLabel={
          state.step === 'look' && state.skipsDetails ? t('sprayWizard.details.save') : t('sprayWizard.next')
        }
        confirmWithoutLabel={
          state.skipsDetails ? t('sprayWizard.look.publishWithout') : t('sprayWizard.look.continueWithout')
        }
        // A reset publishes straight after this step, so its way past says so.
        saveFailedMessage={state.skipsDetails ? t('sprayWizard.look.failedPublish') : t('sprayWizard.look.failed')}
        initialChoice={confirmedChoice}
        onBackgroundConfirmed={onBackgroundConfirmed}
        stepCounter={t('sprayWizard.stepCounter', {
          current: countedSteps.indexOf(state.step) + 1,
          total: countedSteps.length,
        })}
        onSaveStarted={onLookSaveStarted}
        onSaveFailed={onLookSaveFailed}
        onConfirmed={onLookConfirmed}
        // Said before the publish that does it, on every road in: a deep link
        // or a resumed reset never saw the confirm that explained it.
        notice={resetOfWallUuid != null ? t('sprayWizard.reset.archiveNotice') : undefined}
      />
    );
  }

  // The crop step is a screenful of its own for the corner step's reason: a
  // drag on the crop box must never also be a scroll. It is not counted — it
  // is a detour off the photo step, not a step of the flow.
  if (state.step === 'adjust' && state.photo) {
    return (
      <SprayPhotoAdjustStep
        title={t('sprayWizard.adjust.title')}
        body={t('sprayWizard.adjust.body')}
        photo={state.photo}
        processing={state.photoProcessing}
        failed={adjustFailed}
        onDone={(edit) => void applyPhotoEdit(edit)}
        onCancel={goBack}
      />
    );
  }

  // Its own screenful rather than a section of the scrolling page below: the
  // photo is fitted to the space under the header, so all four rings are on
  // screen and a vertical drag is never also a scroll (#5958). Back and Next
  // are in the header; "Reset corners" sits with the photo.
  if (state.step === 'anchors' && state.photo) {
    return (
      <SprayCornerStep
        stepCounter={t('sprayWizard.stepCounter', {
          current: countedSteps.indexOf('anchors') + 1,
          total: countedSteps.length,
        })}
        title={t('sprayWizard.anchors.title')}
        body={t('sprayWizard.anchors.body')}
        photo={state.photo}
        value={state.anchors}
        onChange={(quad) => dispatch({ type: 'ANCHORS_SET', anchors: quad })}
        invalid={state.anchorRejection != null}
        // A new wall's frame IS its first photo (version 1 defines it).
        qualityFrame={state.photo}
        canClear={state.anchors != null && !busy}
        onClear={() => dispatch({ type: 'ANCHORS_CLEARED' })}
      />
    );
  }

  // A settings-style form of its own (`MoreForm`): it fills the screen and
  // scrolls by itself, so it is not boxed into the page below.
  if (state.step === 'details') {
    return (
      <SprayWallDetailsStep
        builder={builder}
        defaultName={defaultWallName}
        saving={detailsSaving}
        error={state.details.error}
      />
    );
  }

  // With the photo on this phone the upload shows it exactly where the scan
  // will sweep it, so the photo stays on screen from the corners through
  // detection. A run without the file keeps the plain progress block below.
  if (state.step === 'upload' && state.photo) {
    const uploadMessage =
      state.upload.error ??
      (state.upload.progress == null
        ? t('sprayWizard.upload.working')
        : t('sprayWizard.upload.percent', { percent: Math.round(state.upload.progress * 100) }));
    return (
      <SprayScanPhoto
        photo={state.photo}
        message={uploadMessage}
        failed={state.upload.error != null}
        band={false}
        // Only once the wall exists: before that, leaving would lose the photo.
        resumeHint={state.wall && !state.upload.error ? t('sprayWizard.upload.resumeHint') : undefined}
      />
    );
  }

  const isResetRun = resetOfWallUuid != null;
  const photo = state.photo;
  const resolveTileTitle = () => {
    if (photo) {
      return t('sprayWizard.photo.tileLabel');
    }
    if (isResetRun) {
      if (cameraAvailable) {
        return t('sprayWizard.reset.heroTitle');
      }
      return t('sprayWizard.reset.heroTitleLibrary');
    }
    if (cameraAvailable) {
      return t('sprayWizard.photo.heroTitle');
    }
    return t('sprayWizard.photo.heroTitleLibrary');
  };
  const tileTitle = resolveTileTitle();
  const tileBody = cameraAvailable ? t('sprayWizard.photo.heroBody') : t('sprayWizard.photo.heroBodyLibrary');
  // 4:3 while empty; the photo's own shape once picked, never past 55% of
  // the window, so the actions under it stay on screen.
  const tileHeight = photo
    ? Math.min(previewHeight(previewWidth, photo), windowHeight * MAX_PREVIEW_HEIGHT_SHARE)
    : (previewWidth * 3) / 4;
  const emptyTileColors = {
    borderColor: withAlpha(brandColors.primary, 0.45),
    backgroundColor: selectByVariant(variant, {
      liquidGlass: systemColors.tertiaryFill,
      material: systemColors.fill,
    }),
  };

  const renderPhotoReplacementActions = () => {
    if (photo) {
      return (
        // Crop happens before the upload, so the server only ever sees
        // the cropped file.
        <View style={styles.photoActions}>
          <Button
            title={t('sprayWizard.photo.adjust')}
            icon="crop.free"
            variant="tonal"
            size="small"
            onPress={openAdjust}
            disabled={photoControlsBusy}
            testID="spray-photo-adjust"
          />
          {/* The way the photo came in: Retake opens the camera, so it is
                  offered only for a camera shot (and only on a binary whose
                  Info.plist declares the camera: on an older one iOS does not
                  deny the request, it terminates). A library pick changes it
                  from the library. */}
          {cameraAvailable && photo.source === 'camera' ? (
            <Button
              title={t('sprayWizard.photo.retake')}
              icon="camera"
              variant="tonal"
              size="small"
              onPress={() => void pickPhoto('camera')}
              disabled={photoControlsBusy}
              testID="spray-photo-retake"
            />
          ) : (
            <Button
              title={t('sprayWizard.photo.change')}
              icon="photo"
              variant="tonal"
              size="small"
              onPress={() => void pickPhoto('library')}
              disabled={photoControlsBusy}
              testID="spray-photo-change"
            />
          )}
        </View>
      );
    }
    if (cameraAvailable) {
      return (
        <Button
          title={t('sprayWizard.photo.fromLibrary')}
          variant="text"
          onPress={() => void pickPhoto('library')}
          disabled={photoControlsBusy}
          testID="spray-photo-library"
        />
      );
    }
    return null;
  };
  return (
    <ScrollView
      style={styles.flex}
      contentInsetAdjustmentBehavior="automatic"
      // Nothing pinned under the page, so it pads only past the home
      // indicator. iOS adds that inset itself under `automatic`.
      contentContainerStyle={[
        styles.content,
        state.step === 'photo' ? styles.photoContent : null,
        formColumnCapped ? styles.tabletContent : null,
        { paddingBottom: spacing[4] + (Platform.OS === 'ios' ? 0 : bottomInset) },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {state.step === 'resuming' ? (
        <View style={styles.doneBlock}>
          {resumeError ? null : <ActivityIndicator />}
          <Text
            variant="subheadline"
            color={resumeError ? systemColors.error : systemColors.secondaryLabel}
            accessibilityLiveRegion="polite"
          >
            {resumeError ?? (isResetRun ? t('sprayWizard.reset.starting') : t('sprayWizard.resume.checking'))}
          </Text>
          {resumeError && !resumeErrorIsFinal ? (
            <Button title={t('sprayWizard.resume.retry')} variant="filled" onPress={retryResume} />
          ) : null}
          {resumeError && (isResetRun || wallUuid) ? (
            <Button title={t('sprayWizard.back')} variant="text" onPress={closeBoardsModal} />
          ) : null}
        </View>
      ) : null}

      {state.step === 'photo' ? (
        <>
          {/* The whole step is one big target: tap the tile, the camera opens
              (the photo library on a phone without one). Once there is a
              photo the tile shows it, and a tap opens the crop. */}
          <PressableSurface
            onPress={photo ? openAdjust : pickFromTile}
            disabled={photoControlsBusy}
            accessibilityRole="button"
            accessibilityLabel={tileTitle}
            // Picked, the tile is the photo and a tap crops it: said as a hint,
            // so it is not a second "Crop or rotate" beside the button below.
            accessibilityHint={photo ? t('sprayWizard.photo.adjust') : tileBody}
            testID="spray-photo-tile"
            style={[
              styles.tile,
              { width: previewWidth, height: tileHeight },
              photo ? styles.tilePicked : [styles.tileEmpty, emptyTileColors],
            ]}
          >
            {photo ? (
              <Image
                source={{ uri: photo.uri }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                accessibilityIgnoresInvertColors
                testID="spray-photo-preview"
              />
            ) : (
              <View style={styles.tileContent} pointerEvents="none">
                <Icon name={cameraAvailable ? 'camera' : 'photo'} size={44} color={brandColors.primary} />
                <View style={styles.titleBlock}>
                  <Text variant="headline" style={styles.centered}>
                    {tileTitle}
                  </Text>
                  <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.centered}>
                    {tileBody}
                  </Text>
                </View>
              </View>
            )}
          </PressableSurface>

          {renderPhotoReplacementActions()}

          {isResetRun ? (
            <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centered}>
              {t('sprayWizard.reset.photoNote')}
            </Text>
          ) : null}

          {/* The resume check runs behind this step. When it fails, Next keeps
              waiting for it, so the failure and the way to ask again are
              said here. */}
          {resumeError ? (
            <View style={styles.resumeError}>
              <Text
                variant="footnote"
                color={systemColors.error}
                style={styles.centered}
                accessibilityLiveRegion="polite"
              >
                {resumeError}
              </Text>
              <Button title={t('sprayWizard.resume.retry')} variant="text" size="small" onPress={retryResume} />
            </View>
          ) : null}

          {/* Said before the upload, not after it fails: Offline mode is a
              switch the climber can turn off right now. */}
          {offlineModeOn ? (
            <Text
              variant="footnote"
              color={brandColors.warning}
              style={styles.centered}
              accessibilityLiveRegion="polite"
              testID="spray-photo-offline"
            >
              {t('sprayWizard.upload.offlineMode')}
            </Text>
          ) : null}

          {/* The photo is the step that decides how many holds the finder
              misses: one tip here, and the long version a tap away. Gone once
              there is a photo, when it is too late to help. Above them, what
              the next few minutes hold, so the first tap is not a leap. */}
          {photo ? null : (
            <>
              <HowItWorks
                steps={[
                  { icon: 'camera', label: t('sprayWizard.photo.howItWorks.snap') },
                  { icon: 'hand.tap', label: t('sprayWizard.photo.howItWorks.holds') },
                  { icon: 'edit', label: t('sprayWizard.photo.howItWorks.name') },
                ]}
                numberLabel={(number, label) => t('sprayWizard.photo.howItWorks.step', { number, label })}
                width={previewWidth}
              />
              <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centered}>
                {t('sprayWizard.photo.tip')}
              </Text>
              <PressableSurface
                onPress={openPhotoGuide}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                style={styles.photoGuideLink}
                accessibilityRole="link"
                accessibilityHint={t('sprayWizard.photo.helpLinkHint')}
                testID="spray-photo-guide"
              >
                <Text variant="subheadline" color={systemColors.accent}>
                  {t('sprayWizard.photo.helpLink')}
                </Text>
              </PressableSurface>
            </>
          )}
          {/* Keep the choice below photo controls before the first upload. */}
          {state.wall ? (
            <SprayWallTrainingConsentRow wallUuid={state.wall.wallUuid} isOwner={viewerOwnsWall} />
          ) : (
            <SprayTrainingConsentField value={builder.trainingConsent} onValueChange={builder.setTrainingConsent} />
          )}
        </>
      ) : null}

      {state.step === 'upload' ? (
        <View style={styles.titleBlock}>
          <Text variant="title3">{t('sprayWizard.upload.title')}</Text>
          {state.upload.error ? (
            <Text variant="subheadline" color={systemColors.error} accessibilityLiveRegion="polite">
              {state.upload.error}
            </Text>
          ) : (
            <ProgressBlock
              label={
                state.upload.progress == null
                  ? t('sprayWizard.upload.working')
                  : t('sprayWizard.upload.percent', { percent: Math.round(state.upload.progress * 100) })
              }
              progress={state.upload.progress}
            />
          )}
          {state.wall && !state.upload.error ? (
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('sprayWizard.upload.resumeHint')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {state.step === 'detect' && state.draft ? (
        <SprayDetectionStep
          wallUuid={state.draft.wallUuid}
          versionId={state.draft.versionId}
          onComplete={detectionCompleted}
          onManual={useManualEditor}
        />
      ) : null}

      {state.step === 'publish' ? (
        <View style={styles.titleBlock}>
          <Text variant="title3">{t('sprayWizard.publish.title')}</Text>
          {state.publish.error ? (
            <Text variant="subheadline" color={systemColors.error} accessibilityLiveRegion="polite">
              {state.publish.error}
            </Text>
          ) : (
            <View style={styles.doneBlock}>
              <ActivityIndicator />
              <Text variant="subheadline" color={systemColors.secondaryLabel} accessibilityLiveRegion="polite">
                {t('sprayWizard.publish.working')}
              </Text>
            </View>
          )}
        </View>
      ) : null}

      {state.step === 'done' ? (
        <View style={styles.doneBlock}>
          <ActivityIndicator />
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {t('sprayWizard.done.body')}
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

/**
 * Delete the local files of a photo nobody will upload: the current render and
 * the compressed base it was cut from. Never the picker's original, which may
 * be the climber's own library file.
 */
function discardPickedPhoto(photo: { uri: string; base: { uri: string } }): void {
  discardLocalPhoto(photo.uri);
  if (photo.base.uri !== photo.uri) {
    discardLocalPhoto(photo.base.uri);
  }
}

/**
 * Three small numbered steps under the opener's tile: the shape of the whole
 * flow in one glance. Quiet on purpose (secondary label, footnote size), and
 * one element to a screen reader.
 */
function HowItWorks({
  steps,
  numberLabel,
  width,
}: {
  steps: readonly { icon: IconName; label: string }[];
  numberLabel: (number: number, label: string) => string;
  /** The tile's width, so the row lines up under it. */
  width: number;
}) {
  const { systemColors } = useTheme();
  const labels = steps.map((step, index) => numberLabel(index + 1, step.label));
  return (
    <View
      style={[styles.howItWorks, { width }]}
      accessible
      accessibilityLabel={labels.join(', ')}
      testID="spray-photo-how-it-works"
    >
      {steps.map((step, index) => (
        <View key={step.icon} style={styles.howItWorksStep}>
          <Icon name={step.icon} size={22} color={systemColors.secondaryLabel} />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.centered}>
            {labels[index]}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * How tall to draw the picked photo at `width`.
 *
 * A picker that could not report a size hands back zeros (`predictCompressedSize`
 * normalises anything worse to the same), and dividing by that aspect yields NaN
 * — which React Native takes as no height at all, so the photo the climber just
 * chose does not appear and nothing says why. Four-by-three is the fallback: it
 * is wrong for some photos and visible for all of them, which is the trade worth
 * making on a step whose whole job is showing the photo back.
 */
function previewHeight(width: number, photo: { width: number; height: number }): number {
  if (!(photo.width > 0) || !(photo.height > 0)) {
    return (width * 3) / 4;
  }
  return (width * photo.height) / photo.width;
}

/**
 * What the editor says over an empty wall, by how detection went. Shown only
 * while the wall has no rings at all, so a scan that found holds says nothing.
 */
function reviewNoticeFor(outcome: DetectionOutcome, t: (key: string) => string, retry: () => void): SprayEditorNotice {
  if (outcome === 'failed') {
    return {
      message: t('sprayWizard.review.detectionFailed'),
      actionLabel: t('sprayWizard.review.retry'),
      onAction: retry,
    };
  }
  if (outcome === 'done') {
    return { message: t('sprayWizard.review.nothingFound') };
  }
  return { message: t('sprayWizard.review.manualOnly') };
}

/** A determinate bar when the work can count itself, a spinner when it cannot. */
function ProgressBlock({ label, progress }: { label: string; progress: number | null }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.progressBlock}>
      {progress == null ? (
        <ActivityIndicator />
      ) : (
        <View style={[styles.progressTrack, { backgroundColor: systemColors.tertiaryBackground }]}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`,
                backgroundColor: systemColors.accent,
              },
            ]}
          />
        </View>
      )}
      <Text variant="subheadline" color={systemColors.secondaryLabel} accessibilityLiveRegion="polite">
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  content: {
    padding: spacing[4],
    gap: spacing[3],
  },
  // The opener breathes a little more, centres its column on the tile, and
  // sits in the middle of the screen rather than leaving its bottom third bare.
  photoContent: {
    gap: spacing[4],
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
  },
  howItWorks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[3],
    paddingHorizontal: spacing[2],
  },
  howItWorksStep: {
    flex: 1,
    alignItems: 'center',
    gap: spacing[1],
  },
  // A full-screen iPad cover: the form keeps a readable column, centred.
  tabletContent: {
    maxWidth: SPRAY_FORM_MAX_WIDTH,
    alignSelf: 'center',
    width: '100%',
  },
  // A title and the line under it.
  titleBlock: {
    gap: spacing[1],
  },
  tile: {
    ...cardCorners,
    overflow: 'hidden',
  },
  tileEmpty: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tilePicked: {
    borderWidth: 0,
  },
  tileContent: {
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[6],
  },
  centered: {
    textAlign: 'center',
  },
  resumeError: {
    alignItems: 'center',
    gap: spacing[1],
  },
  photoGuideLink: {
    alignSelf: 'center',
  },
  photoActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing[2],
  },
  progressBlock: {
    gap: spacing[3],
    paddingVertical: spacing[6],
    alignItems: 'center',
  },
  progressTrack: {
    width: '100%',
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
  doneBlock: {
    gap: spacing[3],
    paddingVertical: spacing[8],
    alignItems: 'center',
  },
});
