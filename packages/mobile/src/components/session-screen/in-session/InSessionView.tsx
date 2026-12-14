import { ClimbActionsPressable } from '../../climb-actions/ClimbActionsPressable';
import { useNativeRootHeader } from '../../../hooks/use-native-root-header';
import { PartnerWorkoutEntry } from '../PartnerWorkoutEntry';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import { useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueSessionWorkoutWrite } from '../../../offline/session-workout-outbox';
import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { getGradeTextColor } from '@boardsesh/play-view';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { countDistinctSessionUsers } from '@boardsesh/queue-runtime';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { Card } from '../../Card';
import { ClimbListItemContent } from '../../ClimbListItemContent';
import { EndSessionSheet } from '../../EndSessionSheet';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { SectionHeader } from '../../SectionHeader';
import { Text } from '../../Text';
import { ScreenTitle } from '../../ScreenTitle';
import { type IconName } from '../../icon-map';
import { useTheme } from '../../../providers/theme-provider';
import { useQueueSessionControls, useQueueActions, useQueueLiveStats } from '../../../providers/queue-provider';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { useSessionDetail, useSessionPreview, useSessionSummary } from '../../../lib/graphql/hooks';
import { runSessionEndExports } from '../../../lib/integrations';
import { SESSION_STORE_REVIEW_CANDIDATE_PARAM, isSessionStoreReviewEligible } from '../../../lib/store-review';
import {
  refreshSessionWhenQueuedTicksLand,
  waitForSessionTicksToSync,
  type SessionTickSyncResult,
} from '../../../offline/session-tick-drain';
import { setDraftComment, clearDraftComment } from '../../../lib/session-comment-draft-store';
import { renderBoardToPlaylistConfig } from '../../../lib/playlists/board-details-for-playlist';
import { isMultiFrameClimb } from '../../../lib/is-multi-frame-climb';
import { tickToClimb } from '../../../lib/tick-to-climb';
import { formatRelativeTime } from '../../../lib/format-relative-time';
import { useTickListActivation } from '../../../lib/playlists/use-tick-list-activation';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useBottomChromeMetrics } from '../../../hooks/use-bottom-chrome-metrics';
import { useScrollEdgeBackdrop } from '../../../hooks/use-scroll-edge-backdrop';
import { useHideOnScroll } from '../../../hooks/use-hide-on-scroll';
import { withAlpha } from '../../../theme/colors';
import { springs } from '../../../theme/animations';
import { borderRadius, spacing } from '../../../theme/tokens';
import { gradeBadgeColor } from '../../you/profile-chart-colors';
import { hapticSelection } from '../../../lib/haptics';
import { reportHandledError } from '../../../lib/error-reporting';
import { track } from '../../../lib/analytics';
import { useToast } from '../../../providers/toast-provider';
import { RecordTopChrome } from '../RecordTopChrome';
import { SessionTitleSheet } from '../SessionTitleSheet';
import { useSessionExitOptions } from '../use-session-exit-options';
import { SessionAnalytics } from './SessionAnalytics';
import { RestTimerArmRow } from '../RestTimerArmRow';
import { WorkoutRunCard } from './WorkoutRunCard';
import { AddWorkoutBlockSheet } from './AddWorkoutBlockSheet';
import { SessionLeaderboard } from './SessionLeaderboard';
import { SessionPresenceRow } from './SessionPresenceRow';
import { SessionVisibilityControl } from './SessionVisibilityControl';
import { sortHardestSends, type HardestSend } from './hardest-sends';
import { getSoleBoardType } from '../../../lib/grade-label';

type InSessionViewProps = {
  /** Render the floating glass chrome (large title + board pill + share). True
   *  in the Record tab; false in the overlay host, where the header strip owns
   *  the top and the share button. */
  showChrome?: boolean;
  /** Open the invite sheet. The chrome docks the share/invite glyph (tab mode). */
  onShare?: () => void;
  /** Open the End-session confirmation (tab mode wires this into the chrome's End
   *  trailing action; overlay mode triggers it from the header strip). */
  onRequestEndSession?: () => void;
  /** Controlled visibility of the End-session confirmation sheet (owned by
   *  SessionScreen so the overlay header strip can open it too). */
  endVisible?: boolean;
  /** Dismiss the End-session confirmation sheet. */
  onEndDismiss?: () => void;
  /** Host overlay offset (0 = presented). The body pull-to-dismiss drives it. Absent in tab mode. */
  translateY?: SharedValue<number>;
  /** Screen height for the dismiss-distance threshold. Absent in tab mode. */
  screenHeight?: number;
};

// Coalesce live-stats-triggered detail refetches: a burst of `SessionStatsUpdated`
// pushes settles into one refetch of the (unbounded) tick list instead of N.
const SESSION_DETAIL_REFETCH_DEBOUNCE_MS = 1500;

type SessionHistoryStatus = 'attempt' | 'send' | 'flash';

const SESSION_HISTORY_STATUSES = new Set<string>(['attempt', 'send', 'flash']);

function isSessionHistoryStatus(status: string): status is SessionHistoryStatus {
  return SESSION_HISTORY_STATUSES.has(status);
}

function isSessionHistoryTick(tick: SessionDetailTick): tick is SessionDetailTick & { status: SessionHistoryStatus } {
  return isSessionHistoryStatus(tick.status);
}

// Icon name per status — colour-free so the map can stay at module scope. The
// matching tint is resolved in render from the scheme-aware theme brand colours
// (see `statusTint`), since `flash`/`send` are brand foregrounds that must lift
// in dark mode.
function statusIcon(status: SessionHistoryStatus): IconName {
  switch (status) {
    case 'flash':
      return 'flash';
    case 'send':
      return 'tick';
    case 'attempt':
      return 'circle';
  }
}

// Resolve the status tint from the current theme. `flash`/`send` are brand
// foregrounds (lifted in dark); `attempt` takes the theme's neutral secondary label.
function statusTint(
  status: SessionHistoryStatus,
  brand: { warning: string; success: string },
  neutral: string,
): string {
  switch (status) {
    case 'flash':
      return brand.warning;
    case 'send':
      return brand.success;
    case 'attempt':
      return neutral;
  }
}

function historyKeyExtractor(tick: SessionDetailTick): string {
  return tick.uuid;
}

type SessionHistoryRowProps = {
  tick: SessionDetailTick;
  status: SessionHistoryStatus;
  participant?: SessionFeedParticipant;
  onPress: (tick: SessionDetailTick) => void;
};

const SessionHistoryRow = memo(function SessionHistoryRow({
  tick,
  status,
  participant,
  onPress,
}: SessionHistoryRowProps) {
  const { t } = useTranslation(['session', 'climbs']);
  const { systemColors, brandColors, chartColors } = useTheme();
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const { getClimbActions } = useDrawerHost();
  const statusIconName = statusIcon(status);
  const statusColor = statusTint(status, brandColors, chartColors.secondaryLabel);
  let statusLabel: string;
  switch (status) {
    case 'flash':
      statusLabel = t('playView.tickBar.flashSaveLabel');
      break;
    case 'send':
      statusLabel = t('playView.tickBar.sendSaveLabel');
      break;
    case 'attempt':
      statusLabel = t('playView.tickBar.attemptLabel');
      break;
  }
  // Memoized on the tick: the menu target feeds useClimbMenu, which rebuilds the
  // native menu's rows whenever its identity changes.
  const climb = useMemo(() => tickToClimb(tick), [tick]);
  const boardConfig = useMemo(
    () => (tick.layoutId ? renderBoardToPlaylistConfig(tick.boardType, tick.layoutId, tick.renderBoard) : null),
    [tick],
  );
  const historyRowLabel = t('mobile.session.historyRowAria', {
    name: tick.climbName ?? t('detail.unknownClimb'),
    status: statusLabel,
  });
  const rowAccessibilityLabel = isMultiFrameClimb(climb?.framesCount)
    ? `${historyRowLabel}, ${t('mobile.climbRow.frameCount', { ns: 'climbs', count: climb.framesCount })}`
    : historyRowLabel;
  const subtitleParts = [
    participant?.displayName ?? null,
    status === 'flash' ? null : t('detail.attemptCount', { count: tick.attemptCount }),
    formatRelativeTime(tick.climbedAt),
  ].filter((part): part is string => !!part);
  const subtitle = subtitleParts.join(' · ');
  const rawGradeLabel = tick.difficultyName ?? null;
  const gradeLabel =
    formatGradeByDifficultyId(tick.difficulty, tick.boardType) ??
    formatGrade(rawGradeLabel, tick.boardType) ??
    rawGradeLabel;
  const gradeColor = gradeLabel ? gradeBadgeColor(rawGradeLabel ?? gradeLabel) : undefined;

  const handlePress = () => {
    hapticSelection();
    onPress(tick);
  };

  const tickAngle = tick.angle;
  const menuTarget = useMemo(
    () =>
      climb && boardConfig
        ? getClimbActions(climb, {
            boardName: boardConfig.boardName,
            layoutId: boardConfig.layoutId,
            sizeId: boardConfig.sizeId,
            setIds: boardConfig.setIds.join(','),
            angle: tickAngle,
          })
        : null,
    [climb, boardConfig, tickAngle, getClimbActions],
  );

  return (
    <View>
      <ClimbActionsPressable
        target={menuTarget}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={rowAccessibilityLabel}
        style={[styles.historyRow, { backgroundColor: systemColors.secondaryBackground }]}
      >
        <View style={styles.historyStatusSlot}>
          <View style={[styles.historyStatusIcon, { backgroundColor: withAlpha(statusColor, 0.15) }]}>
            <Icon name={statusIconName} size={14} color={statusColor} />
          </View>
        </View>

        {climb && boardConfig ? (
          <ClimbListItemContent
            climb={climb}
            boardName={boardConfig.boardName}
            layoutId={boardConfig.layoutId}
            sizeId={boardConfig.sizeId}
            setIds={boardConfig.setIds.join(',')}
            angle={tick.angle}
            showAscentStatus={false}
          />
        ) : (
          <>
            <View style={styles.historyTextColumn}>
              <Text emphasized variant="body" numberOfLines={1}>
                {tick.climbName ?? t('detail.unknownClimb')}
              </Text>
              <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
            {gradeLabel && gradeColor ? (
              <View style={[styles.historyGradePill, { backgroundColor: gradeColor }]}>
                <Text variant="caption1" color={getGradeTextColor(gradeColor)} style={styles.historyGradeText}>
                  {gradeLabel}
                </Text>
              </View>
            ) : null}
          </>
        )}
      </ClimbActionsPressable>
      <View style={[styles.historySeparator, { backgroundColor: systemColors.separator }]} />
    </View>
  );
});

export function InSessionView({
  showChrome = false,
  onShare,
  onRequestEndSession,
  endVisible = false,
  onEndDismiss,
  translateY,
  screenHeight,
}: InSessionViewProps) {
  const nativeRootHeader = useNativeRootHeader();
  const { t } = useTranslation('session');
  const { systemColors, features } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomChrome = useBottomChromeMetrics();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { sessionId, participantId } = useQueueSessionControls();
  const { endSession, clearSession, getQueueSnapshot } = useQueueActions();
  const { liveStats, sessionUsers } = useQueueLiveStats();
  // End-for-everyone vs. drop-out-quietly, and which of the two this device
  // leads with. See use-session-exit-options for the id-space reasoning.
  const { canEnd, startedOnThisDevice, defaultMode } = useSessionExitOptions();

  // Seed the live view from the full session detail (rich grade split, flashes,
  // per-participant flashes, and the tick list used for hardest-send names and
  // session history). `liveStats` overlays the seed so aggregates update without
  // polling.
  const detailQuery = useSessionDetail(sessionId ?? undefined);
  const detail = detailQuery.data;
  // The session preview (GET_SESSION) is the primary title source: unlike
  // sessionDetail — which is null until the first tick — it resolves for a
  // freshly started session, which is exactly when climbers name it.
  const { data: sessionPreview } = useSessionPreview(sessionId ?? undefined);

  // The live session title: the creator-set name, or the default "Session" label.
  // Drives both the in-body glass large title and the Material app-bar title.
  // Truthy guard (not ??): an empty-string name must still fall back to the
  // localized default title, matching SessionDetailScreen's guard.
  const sessionTitle = sessionPreview?.name || detail?.sessionName || t('mobile.session.headerActive');

  // The rename sheet (opened from the title's edit affordance on either variant).
  const [titleSheetVisible, setTitleSheetVisible] = useState(false);
  const openTitleSheet = useCallback(() => {
    hapticSelection();
    setTitleSheetVisible(true);
  }, []);
  const closeTitleSheet = useCallback(() => setTitleSheetVisible(false), []);

  // "Add a block" (#5379): grow the workout, or start one, without restarting.
  const [addBlockVisible, setAddBlockVisible] = useState(false);
  const openAddBlock = useCallback(() => setAddBlockVisible(true), []);
  const closeAddBlock = useCallback(() => setAddBlockVisible(false), []);

  // Only trust a live push that belongs to the CURRENT session. After a direct
  // A->B session switch the provider resets liveStats, but this guards the
  // window (and any late A push) so we never attribute the previous session's
  // numbers to this one.
  const live = liveStats && liveStats.sessionId === sessionId ? liveStats : null;

  // startedAt isn't carried by the live push, so the ticking timer reads it from
  // a single summary query.
  const summaryQuery = useSessionSummary(sessionId);
  const startedAt = summaryQuery.data?.startedAt ?? null;

  // Board type for the session-end integration exports (Apple Health workout
  // metadata + lap mapping). Falls back to '' when the active board hasn't
  // resolved — the export still records a workout, just without a board label.

  // Refresh detail whenever live tick aggregates move so the history list and
  // hardest-send names catch the newly logged tick. The live push only carries
  // aggregates (not the tick list), so a refetch is the only path by which a new
  // tick reaches the history list — we can't drop it. But it pulls the full
  // unbounded tick list, so we DEBOUNCE it: rapid pushes (the party stats stream
  // is debounced server-side to ≤1/2s, and a busy party can still log several in
  // a row) coalesce into a single refetch rather than one per push.
  const liveTickCount = live?.tickCount ?? null;
  const liveHardestGrade = live?.hardestGrade ?? null;
  useEffect(() => {
    if (!sessionId) {
      return undefined;
    }
    if (liveTickCount == null && !liveHardestGrade) {
      return undefined;
    }
    const handle = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['sessionDetail', sessionId] });
    }, SESSION_DETAIL_REFETCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [sessionId, liveTickCount, liveHardestGrade, queryClient]);

  // Live push takes precedence over the seed for every aggregate.
  const sends = live?.totalSends ?? detail?.totalSends ?? 0;
  const flashes = live?.totalFlashes ?? detail?.totalFlashes ?? 0;
  const gradeDistribution = live?.gradeDistribution ?? detail?.gradeDistribution ?? [];
  const participants = live?.participants ?? detail?.participants ?? [];
  const hardestGrade = live?.hardestGrade ?? detail?.hardestGrade ?? null;
  const sessionBoardType = getSoleBoardType(detail?.boardTypes);

  const isMultiUser = participants.length > 1;

  // Hardest send(s) to celebrate. Solo: the session's single hardest (grade from
  // the aggregate, climb name mined from the tick list). Party: each climber's
  // own hardest send, hardest first, so everyone's effort shows with their face.
  const hardestSends = useMemo<HardestSend[]>(() => {
    const sendTicks = (detail?.ticks ?? []).filter((tick) => tick.status !== 'attempt');
    if (!isMultiUser) {
      if (!hardestGrade) {
        return [];
      }
      let bestName: string | null = null;
      let bestDifficultyId: number | null = null;
      let bestBoardType: string | null = null;
      let bestDifficulty = -Infinity;
      for (const tick of sendTicks) {
        const difficulty = tick.difficulty ?? -Infinity;
        if (difficulty > bestDifficulty) {
          bestDifficulty = difficulty;
          bestDifficultyId = tick.difficulty ?? null;
          bestName = tick.climbName ?? null;
          bestBoardType = tick.boardType;
        }
      }
      return [{ difficultyId: bestDifficultyId, grade: hardestGrade, climbName: bestName, boardType: bestBoardType }];
    }
    const bestByUser = new Map<string, SessionDetailTick>();
    for (const tick of sendTicks) {
      const current = bestByUser.get(tick.userId);
      if (!current || (tick.difficulty ?? -Infinity) > (current.difficulty ?? -Infinity)) {
        bestByUser.set(tick.userId, tick);
      }
    }
    const hardestSendsByUser = [...bestByUser.entries()]
      .map(([userId, tick]) => {
        const participant = participants.find((entry) => entry.userId === userId);
        return {
          userId,
          displayName: participant?.displayName ?? null,
          avatarUrl: participant?.avatarUrl ?? null,
          difficultyId: tick.difficulty ?? null,
          grade: tick.difficultyName ?? '',
          climbName: tick.climbName,
          boardType: tick.boardType,
        };
      })
      .filter((entry) => entry.grade);
    return sortHardestSends(hardestSendsByUser);
  }, [detail?.ticks, participants, isMultiUser, hardestGrade]);

  const sessionHistoryTicks = useMemo(
    () =>
      (detail?.ticks ?? [])
        .filter(isSessionHistoryTick)
        .sort((first, second) => tickTimeMs(second.climbedAt) - tickTimeMs(first.climbedAt)),
    [detail?.ticks],
  );

  // Our own database user id (for the "you" highlight in the leaderboard).
  // Undefined when we can't resolve it; the leaderboard handles that.
  const selfUserId = useMemo(
    () => sessionUsers.find((user) => user.id === participantId)?.userId ?? null,
    [sessionUsers, participantId],
  );

  // Renaming is creator-only server-side. Hide the affordance only when we
  // POSITIVELY know the viewer isn't the owner — ownership is unknown for a
  // fresh zero-tick session (sessionDetail is null), and that is overwhelmingly
  // the creator's own session, so unknown keeps the affordance.
  const canEditTitle = !detail?.ownerUserId || !selfUserId || detail.ownerUserId === selfUserId;

  const participantByUserId = useMemo(() => {
    const entries = new Map<string, SessionFeedParticipant>();
    for (const participant of participants) {
      entries.set(participant.userId, participant);
    }
    return entries;
  }, [participants]);

  // A history tick opens playing from this session's ticks, newest first, as
  // the history lists them (issue #6665). It used to make the climb current for
  // everyone with a fresh queue entry, so in a crew it took a crewmate's wall
  // and queued a second copy of a climb already there. Now it follows every
  // list's rules: a preview unless this phone drives the wall, and while it
  // does the climb goes up like any list tap.
  const handlePressHistoryTick = useTickListActivation<SessionDetailTick>({
    sourceId: `session:${sessionId ?? ''}`,
    label: t('playView.track.sessionClimbs'),
    rows: sessionHistoryTicks,
  });

  // Swipe-down-to-dismiss from the body (overlay mode only). Drag the sheet only
  // when the inner scroll is at the top and the pull is downward; otherwise the
  // scroll handles it. Drives the host's translateY and springs back on release.
  // In tab mode (translateY/screenHeight absent) there's nothing to dismiss to,
  // so the gesture is omitted and the normal content scroll stands alone.
  const overlayMode = translateY !== undefined && screenHeight !== undefined;
  const scrollOffset = useSharedValue(0);
  const startedAtTop = useSharedValue(true);
  // Tells the Material app bar when the session list has scrolled under it.
  const scrollEdge = useScrollEdgeBackdrop();
  // The Android nav bar hides as the session list scrolls down.
  const edgeOnScroll = useHideOnScroll(scrollEdge.list?.listProps.onScroll);
  // FlashList forwards a plain JS scroll event (it isn't a reanimated host
  // component), so we mirror the offset into the shared value here. The dismiss
  // gesture only reads `scrollOffset.value <= 0` on start, so JS-thread latency
  // is immaterial.
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffset.value = event.nativeEvent.contentOffset.y;
      edgeOnScroll?.(event);
    },
    [scrollOffset, edgeOnScroll],
  );
  // Measured chrome height (incl. the top safe-area inset) so the list pads its
  // top by it. Only used when the floating chrome renders (tab mode).
  const [chromeHeight, setChromeHeight] = useState(() => insets.top + 56);
  // Teach the share affordance while solo — an in-body row, since the chrome's
  // bare glass glyph can't carry a label. Drops once a friend joins.
  const soloInvite = countDistinctSessionUsers(sessionUsers) <= 1;
  const dismissGesture = useMemo(() => {
    if (translateY === undefined || screenHeight === undefined) {
      return null;
    }
    return Gesture.Pan()
      .activeOffsetY(12)
      .onStart(() => {
        startedAtTop.value = scrollOffset.value <= 0;
      })
      .onUpdate((event) => {
        if (startedAtTop.value && event.translationY > 0) {
          translateY.value = event.translationY;
        }
      })
      .onEnd(() => {
        if (!startedAtTop.value) {
          return;
        }
        translateY.value = withSpring(0, springs.gentle);
      });
  }, [translateY, screenHeight, scrollOffset, startedAtTop]);

  const [isEnding, setIsEnding] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  // Optional end-of-session recap. Cleared whenever the active session changes
  // (start / join / end) so a new session never inherits the previous draft.
  const [endNotes, setEndNotes] = useState('');
  useEffect(() => {
    setEndNotes('');
  }, [sessionId]);
  // End moved to the top chrome's trailing slot, so the bottom edge keeps only the
  // global current-climb chrome + tab bar (no third glass band). The Material-vs-glass
  // arbitration — and the tab-bar double-count it avoids — lives in
  // computeBottomChromeMetrics (see `inSessionListBottom`).
  const listBottomPadding = bottomChrome.inSessionListBottom;

  const handleConfirmEnd = useCallback(async () => {
    setIsEnding(true);
    const trimmedNotes = endNotes.trim();
    // Captured before endSession(), which clears the active session id.
    const endingSessionId = sessionId;
    try {
      // Persist the recap BEFORE the mutation so a dropped network write is
      // recoverable — the summary screen seeds its editor from this draft when
      // the server notes come back empty.
      if (trimmedNotes && endingSessionId) {
        await setDraftComment(endingSessionId, trimmedNotes);
      }
      // Give ticks still in the offline outbox up to 3 s to land first: the
      // server builds the summary (and the Strava export) from the ticks it
      // has, so ending right after the last tick read "0 attempts" (#6903).
      // Never throws; the session ends whatever it returns. Run by endSession
      // after it marks the session as ending, so a remote end is suppressed.
      // Starts as timedOut so a beforeEnd that never ran fails safe: no review
      // prompt, and the late-tick refresh still watches.
      const tickSync: { result: SessionTickSyncResult } = { result: 'timedOut' };
      const summary = await endSession({
        notes: trimmedNotes,
        beforeEnd: async (id) => {
          tickSync.result = await waitForSessionTicksToSync(id, queryClient);
          // The workout's last copy, with every tick it logged mapped to its
          // climb (#6903). Queued after the wait, so it drains after any tick
          // still queued and the server keeps those ticks' entries. The queue
          // is still here, so a climb the run never captured is filled in.
          await enqueueSessionWorkoutWrite(id, { queryClient, queueItems: getQueueSnapshot().queue });
        },
      });
      onEndDismiss?.();
      if (summary) {
        // The recap landed with the session — drop the local draft and clear the
        // field so a re-open starts empty.
        if (endingSessionId) {
          void clearDraftComment(endingSessionId);
        }
        setEndNotes('');
        // Fire the device-local integration exports (Apple Health) before we
        // navigate. Fire-and-forget — the export is async + best-effort and must
        // never block or derail the summary navigation; the registry swallows any
        // rejection. The manual save button on the summary screen shares the same
        // dedup guard, so this won't double-write.
        runSessionEndExports(summary, {});
        // Some of this session's ticks may still be queued on the phone, so the
        // summary is short of them for now: refresh it when they land, and
        // hold back the store-review prompt.
        const ticksStillQueued = tickSync.result === 'timedOut' || tickSync.result === 'offline';
        if (ticksStillQueued) {
          refreshSessionWhenQueuedTicksLand(summary.sessionId, queryClient);
        }
        const summaryParams =
          isSessionStoreReviewEligible(summary) && !ticksStillQueued
            ? { sessionId: summary.sessionId, reviewCandidate: SESSION_STORE_REVIEW_CANDIDATE_PARAM }
            : { sessionId: summary.sessionId };
        router.push({ pathname: '/(tabs)/record/summary', params: summaryParams });
      }
    } catch (error) {
      // Surface the failure (the sheet stays open so the user can retry) rather than
      // leaving a thrown endSession() as a silent unhandled rejection.
      reportHandledError(error, { tags: { source: 'endSession' } });
    } finally {
      // Always clear the spinner — without this a thrown endSession() would leave the
      // confirm button spinning forever and the sheet undismissable.
      setIsEnding(false);
    }
  }, [endSession, router, onEndDismiss, endNotes, sessionId, queryClient, getQueueSnapshot]);

  // Drop out WITHOUT ending the session for anyone else (#3502). Deliberately
  // NOT `clearSession()`: `notifyServer` emits LEAVE_SESSION so peers see the
  // departure now instead of after the 60s disconnect grace, and the driver /
  // presence release happens immediately. No summary, no navigation, no
  // Apple Health export — none of those belong to a member who merely left.
  const handleConfirmLeave = useCallback(async () => {
    setIsLeaving(true);
    try {
      await clearSession({ notifyServer: true });
      track(SHARED_EVENTS.SessionLeft, { startedOnThisDevice, couldHaveEnded: canEnd });
      onEndDismiss?.();
      showToast(t('mobile.toast.leftSession'), 'success');
    } catch (error) {
      // clearSession swallows its own LEAVE_SESSION failure, so reaching here
      // means local teardown itself threw — surface it rather than leaving the
      // climber staring at a sheet that did nothing. The sheet deliberately
      // stays open so they can retry (same call as handleConfirmEnd's catch);
      // "Keep climbing" and pan-down are still there to back out.
      reportHandledError(error, { tags: { source: 'leaveSession' } });
      showToast(t('mobile.queue.actionFailed'), 'error');
    } finally {
      setIsLeaving(false);
    }
  }, [clearSession, onEndDismiss, showToast, t, startedOnThisDevice, canEnd]);

  // Stable dismiss handler so the always-mounted EndSessionSheet doesn't get a fresh
  // onDismiss ref every render (onEndDismiss is optional, hence the wrapper).
  const handleEndDismiss = useCallback(() => onEndDismiss?.(), [onEndDismiss]);

  // The history tick list is unbounded (it grows with every logged ascent in a
  // long party session), so it virtualizes through a FlashList instead of a
  // `.map` inside a ScrollView. The presence row + analytics ride as the list
  // header and the leaderboard as the footer, keeping the screen one scroll
  // surface. The rounded "card" look around the rows is preserved by rounding
  // the first/last row corners (they share the secondary-background fill).
  const lastHistoryIndex = sessionHistoryTicks.length - 1;
  const renderHistoryRow = useCallback(
    ({ item: tick, index }: { item: SessionDetailTick & { status: SessionHistoryStatus }; index: number }) => (
      <View
        style={[
          { backgroundColor: systemColors.secondaryBackground },
          index === 0 ? styles.historyListFirst : null,
          index === lastHistoryIndex ? styles.historyListLast : null,
        ]}
      >
        <SessionHistoryRow
          tick={tick}
          status={tick.status}
          participant={participantByUserId.get(tick.userId)}
          onPress={handlePressHistoryTick}
        />
      </View>
    ),
    [systemColors.secondaryBackground, lastHistoryIndex, participantByUserId, handlePressHistoryTick],
  );

  const listHeader = (
    <View style={styles.headerContent}>
      {/* The screen's identity in-body under the floating chrome, collapsing into
          the centred header capsule on scroll. Only meaningful in tab mode; the
          overlay header strip already names the screen, so it's hidden there. On
          Material the app bar owns the title, so the in-body large title is gated
          off there too. */}
      {showChrome && !nativeRootHeader && features.inBodyLargeTitle ? (
        <PressableSurface
          onPress={canEditTitle ? openTitleSheet : undefined}
          feedback="opacity"
          opacityTo={0.6}
          hitSlop={8}
          accessibilityRole={canEditTitle ? 'button' : undefined}
          // The label carries the session name; the rename action is the hint so
          // screen readers never lose the title itself.
          accessibilityLabel={sessionTitle}
          accessibilityHint={canEditTitle ? t('mobile.session.editTitleAria') : undefined}
          style={styles.titleRow}
        >
          <ScreenTitle style={styles.screenTitle} numberOfLines={1}>
            {sessionTitle}
          </ScreenTitle>
          {canEditTitle ? <Icon name="edit" size={20} color={systemColors.secondaryLabel} /> : null}
        </PressableSurface>
      ) : null}

      <SessionPresenceRow sessionId={sessionId} users={sessionUsers} />
      <PartnerWorkoutEntry sessionId={sessionId} onEndCurrentSession={canEnd ? onRequestEndSession : undefined} />

      {/* Solo teaching row for the chrome's bare share glyph (tab mode). A glass
          square can't hold a label, so the affordance is explained here until a
          friend joins. Laid out as a ListRow-style leading icon / label / chevron
          inside a pressable Card (so it picks up the glass-vs-material surface)
          without ListRow's extra inset doubling the card padding. */}
      {showChrome && onShare && soloInvite ? (
        <Card onPress={onShare}>
          <View style={styles.inviteRow}>
            <Icon name="person.badge.plus" size={22} color={systemColors.accent} />
            <View style={styles.inviteTextColumn}>
              <Text emphasized variant="body" color={systemColors.accent}>
                {t('mobile.session.invite')}
              </Text>
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('mobile.session.inviteSubtitle')}
              </Text>
            </View>
            <Icon name="chevron.right" size={18} color={systemColors.tertiaryLabel} />
          </View>
        </Card>
      ) : null}

      <SessionAnalytics
        sends={sends}
        flashes={flashes}
        hardestSends={hardestSends}
        startedAt={startedAt}
        gradeDistribution={gradeDistribution}
        boardName={sessionBoardType}
      />

      {/* The workout you generated at Start (#5379): its stages, where you are
          in it, and "Add a block". A session without one gets a single row to
          add its first block. */}
      <WorkoutRunCard onAddBlock={openAddBlock} />

      {/* Turn the rest timer on for the session you're in (#5378), and see it
          without leaving the Record tab. */}
      <RestTimerArmRow />

      {/* "Show this session live", creator only. Renders nothing for joiners. */}
      <SessionVisibilityControl
        sessionId={sessionId ?? null}
        selfUserId={selfUserId}
        startedOnThisDevice={startedOnThisDevice}
      />

      <View>
        {/* SectionHeader self-insets 16px; the list already pads 16, so bleed the
            header back by 16 to keep its label flush with the screen gutter. */}
        <View style={styles.sectionHeaderBleed}>
          <SectionHeader title={t('mobile.session.inHistoryTitle')} />
        </View>
        {sessionHistoryTicks.length === 0 ? (
          <Card>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {t('mobile.session.inHistoryEmpty')}
            </Text>
          </Card>
        ) : null}
      </View>
    </View>
  );

  const listFooter = (
    <View style={styles.footerContent}>
      <SessionLeaderboard participants={participants} selfUserId={selfUserId} />
    </View>
  );

  // Tab mode insets the list top by the measured floating-chrome height; the
  // overlay host renders its own header strip above, so just a small inset there.
  const listPaddingTop = showChrome ? chromeHeight : spacing[2];

  const scrollView = (
    <FlashList
      style={styles.scroll}
      data={sessionHistoryTicks}
      renderItem={renderHistoryRow}
      keyExtractor={historyKeyExtractor}
      ListHeaderComponent={listHeader}
      ListFooterComponent={listFooter}
      // Tab mode only: RNGH must see this scroll to arbitrate against RecordTopChrome's opaque Material container; native host kept in overlay so the dismiss pan wins.
      renderScrollComponent={showChrome ? GestureScrollView : undefined}
      nestedScrollEnabled={showChrome}
      // The floating chrome owns the top inset (tab mode), so pad manually by the
      // measured chrome height and never auto-inset under the (absent) header.
      contentInsetAdjustmentBehavior={showChrome && nativeRootHeader ? 'automatic' : 'never'}
      contentContainerStyle={{
        paddingHorizontal: spacing[4],
        paddingTop: listPaddingTop,
        paddingBottom: listBottomPadding,
      }}
      scrollIndicatorInsets={{ top: showChrome ? chromeHeight : 0 }}
      showsVerticalScrollIndicator={false}
      {...scrollEdge.list?.listProps}
      onScroll={handleScroll}
      scrollEventThrottle={16}
      bounces={false}
    />
  );

  const body = (
    <View style={styles.container}>
      {scrollView}

      {showChrome ? (
        <RecordTopChrome
          title={sessionTitle}
          onEditTitle={canEditTitle ? openTitleSheet : undefined}
          onHeightChange={setChromeHeight}
          scrollEdge={scrollEdge.backdrop}
          onShare={onShare}
          onEndSession={onRequestEndSession}
          exitVariant={defaultMode}
        />
      ) : null}

      <SessionTitleSheet
        visible={titleSheetVisible}
        sessionId={sessionId ?? null}
        currentName={detail?.sessionName ?? null}
        onClose={closeTitleSheet}
      />

      <AddWorkoutBlockSheet visible={addBlockVisible} onClose={closeAddBlock} />

      <EndSessionSheet
        visible={endVisible}
        onDismiss={handleEndDismiss}
        onConfirm={() => void handleConfirmEnd()}
        onLeave={() => void handleConfirmLeave()}
        isEnding={isEnding}
        isLeaving={isLeaving}
        climbCount={sessionHistoryTicks.length}
        notes={endNotes}
        onNotesChange={setEndNotes}
        defaultMode={defaultMode}
        canEnd={canEnd}
      />
    </View>
  );

  // Overlay mode wraps the body in the pull-to-dismiss detector; tab mode
  // renders the body as-is so the inner scroll runs unobstructed.
  if (overlayMode && dismissGesture) {
    return <GestureDetector gesture={dismissGesture}>{body}</GestureDetector>;
  }

  return body;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  headerContent: {
    gap: spacing[5],
  },
  // The list pads its content by 16px; the largeTitle rides at that gutter, so it
  // needs no extra horizontal padding (it collapses into the chrome capsule).
  screenTitle: {
    paddingBottom: spacing[2],
    // Truncate long names so the trailing edit glyph always stays on screen.
    flexShrink: 1,
  },
  // The tappable large-title row: the collapsing title plus a trailing edit glyph
  // that opens the rename sheet.
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  // SectionHeader self-insets 16px; the list already pads 16, so bleed the header
  // back by 16 to keep its label flush with the screen gutter.
  sectionHeaderBleed: {
    marginHorizontal: -spacing[4],
  },
  footerContent: {
    marginTop: spacing[5],
  },
  // First/last history rows round the card's outer corners, reproducing the
  // single rounded-card look the old `.map`-in-a-View had (it had
  // overflow:hidden + borderRadius on the wrapping View). The first row also
  // takes the spacing[2] label→card gap that lived inside `historySection`.
  historyListFirst: {
    marginTop: spacing[2],
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
    overflow: 'hidden',
  },
  historyListLast: {
    borderBottomLeftRadius: borderRadius.lg,
    borderBottomRightRadius: borderRadius.lg,
    overflow: 'hidden',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing[3],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
  },
  historyStatusSlot: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyStatusIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyTextColumn: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  historyGradePill: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: borderRadius.sm,
    flexShrink: 0,
  },
  historyGradeText: {
    fontWeight: '700',
  },
  historySeparator: {
    height: StyleSheet.hairlineWidth,
    marginStart: spacing[3] + 28 + spacing[3],
  },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  inviteTextColumn: {
    flex: 1,
    gap: 2,
  },
});
