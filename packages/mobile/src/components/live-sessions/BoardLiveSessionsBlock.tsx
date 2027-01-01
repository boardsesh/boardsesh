// "Climbing here now" in the board sheet: live sessions on the wall the climber
// is standing at. Self-subscribing and memoised so the panel's list header only
// rebuilds on the board id, not on every poll of this query.

import { memo, useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { AvatarGroup } from '../you/AvatarGroup';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { useIsAppBackgrounded } from '../../lib/app-visibility';
import { useBoardLiveSessions } from '../../lib/graphql/hooks/use-live-sessions';
import { useProfile } from '../../lib/graphql/hooks';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useQueueSessionId } from '../../providers/queue-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { useLivePulseDriver } from './LiveDot';
import { LiveActionPill, LiveGradeChip, LiveStatusDot } from './LiveBadges';
import { startedAtKeyFor, useElapsedClock } from './use-elapsed-clock';
import { useLiveSessionColors } from './use-live-session-colors';
import {
  countLiveNow,
  describeLiveNames,
  elapsedParts,
  isQuietSession,
  type LiveCardModel,
} from './live-session-model';
import { elapsedShort, liveNamesCopy, startedSpoken } from './live-session-copy';

/** Rows shown before "N more". A capped `.map`, so no list virtualization needed. */
export const BOARD_LIVE_SESSIONS_MAX_ROWS = 3;
const EMPTY_CARDS: LiveCardModel[] = [];
const ROW_AVATAR_SIZE = 32;

export type BoardLiveSessionsBlockProps = {
  /** The board-presence board id; null renders nothing. */
  boardId: number | null;
  boardUuid?: string | null;
  /**
   * Close the sheet and wait for it to settle before routing away: pushing the
   * native /join modal mid-dismiss is the handoff docs/mobile/mobile-sheets-vs-routes.md
   * warns about. Resolves false when the handoff was aborted.
   */
  onBeforeNavigate?: () => Promise<boolean>;
};

type RowProps = {
  card: LiveCardModel;
  nowMs: number;
  viewerUserId: string | null;
  formatGrade: (grade: string | null | undefined, boardName?: string | null) => string | null;
  onPress: (card: LiveCardModel) => void;
};

const BoardLiveSessionRow = memo(function BoardLiveSessionRow({
  card,
  nowMs,
  viewerUserId,
  formatGrade,
  onPress,
}: RowProps) {
  const { t } = useTranslation('feed');
  const colors = useLiveSessionColors();
  const names = liveNamesCopy(describeLiveNames(card, viewerUserId), t);
  const quiet = isQuietSession(card);
  const elapsed = elapsedParts(card.startedAtMs, nowMs);
  const grade = card.hardestSendGrade
    ? (formatGrade(card.hardestSendGrade, card.boardType) ?? card.hardestSendGrade)
    : null;
  const sends = card.sendCount > 0 ? t('mobile.liveSessions.sends', { count: card.sendCount }) : null;
  const meta = [elapsedShort(elapsed, t), sends].filter((part): part is string => part != null).join(' · ');
  const spoken = [
    names.spoken,
    quiet ? t('mobile.liveSessions.a11y.quietNow') : t('mobile.liveSessions.a11y.liveNow'),
    startedSpoken(elapsed, t),
    sends,
    grade ? t('mobile.liveSessions.a11y.hardest', { grade }) : null,
  ]
    .filter((part): part is string => part != null)
    .join(', ');
  const handlePress = useCallback(() => onPress(card), [onPress, card]);

  const resolveParticipants = () => {
    if (card.participants.length > 0) {
      return card.participants;
    }
    if (card.host) {
      return [card.host];
    }
    return [];
  };
  return (
    <PressableSurface
      testID="board-live-session-row"
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={t('mobile.liveSessions.a11y.hint')}
      style={[styles.row, { backgroundColor: colors.surface }]}
    >
      <AvatarGroup
        participants={resolveParticipants()}
        total={Math.max(card.participantCount, card.participants.length)}
        size={ROW_AVATAR_SIZE}
        max={3}
        interactive={false}
        ringColor={colors.surface}
        highlightUserId={card.host?.userId ?? null}
        highlightColor={colors.live}
      />
      <View style={styles.rowText}>
        <View style={styles.namesRow}>
          <Text emphasized variant="subheadline" color={colors.label} numberOfLines={1} style={[styles.shrink]}>
            {names.names}
          </Text>
          {names.extra ? (
            <Text emphasized variant="subheadline" color={colors.label} style={[styles.noShrink]}>
              {` ${names.extra}`}
            </Text>
          ) : null}
        </View>
        <View style={styles.metaRow}>
          <LiveStatusDot color={quiet ? colors.meta : colors.live} quiet={quiet} />
          <Text variant="footnote" color={colors.meta} numberOfLines={1} style={styles.shrink}>
            {meta}
          </Text>
          {grade && card.hardestSendGrade ? <LiveGradeChip rawGrade={card.hardestSendGrade} label={grade} /> : null}
        </View>
      </View>
      {/* The climber is standing at this wall, so Join is the filled primary. */}
      <LiveActionPill
        label={card.viewerIsMember ? t('mobile.liveSessions.actions.open') : t('mobile.liveSessions.actions.join')}
        colors={colors}
      />
    </PressableSurface>
  );
});

function BoardLiveSessionsBlockComponent({ boardId, boardUuid = null, onBeforeNavigate }: BoardLiveSessionsBlockProps) {
  const { t } = useTranslation('feed');
  const colors = useLiveSessionColors();
  const backgrounded = useIsAppBackgrounded();
  const { formatGrade } = useGradeFormat();
  const { data: profile } = useProfile();
  const viewerUserId = profile?.id ?? null;
  const { sessionId: queueSessionId } = useQueueSessionId();
  const queueSessionIdRef = useRef(queueSessionId);
  queueSessionIdRef.current = queueSessionId;

  const query = useBoardLiveSessions(boardId, boardId != null, boardUuid);
  const offline = useOfflineQueryState(query);
  const cards = query.data ?? EMPTY_CARDS;
  const hasRows = cards.length > 0;

  const nowMs = useElapsedClock(hasRows && !backgrounded, startedAtKeyFor(cards));
  // Only sessions with somebody connected pulse; a quiet row's dot is static.
  useLivePulseDriver(countLiveNow(cards) > 0 && !backgrounded);

  // Once per sheet open (the panel unmounts on dismiss), with settled data.
  const viewedRef = useRef(false);
  const resolveSettledState = () => {
    if (query.data !== undefined) {
      if (hasRows) {
        return 'loaded' as const;
      }
      return 'empty' as const;
    }
    if (offline.isBlocked) {
      if (offline.reason === 'offline' || offline.reason === 'offline_mode') {
        return 'offline' as const;
      }
      return 'error' as const;
    }
    return null;
  };
  const settledState = resolveSettledState();
  const cardCount = cards.length;
  useEffect(() => {
    if (settledState == null || viewedRef.current) {
      return;
    }
    viewedRef.current = true;
    track(SHARED_EVENTS.LiveSessionsShelfViewed, { surface: 'board_sheet', count: cardCount, state: settledState });
  }, [settledState, cardCount]);

  // One handoff at a time: a second tap while the sheet is settling must not
  // queue a second push. Claimed before the first await.
  const leavingRef = useRef(false);
  const leaveSheetThen = useCallback(
    async (navigate: () => void) => {
      if (leavingRef.current) {
        return;
      }
      leavingRef.current = true;
      try {
        const proceed = onBeforeNavigate ? await onBeforeNavigate() : true;
        if (proceed) {
          navigate();
        }
      } finally {
        leavingRef.current = false;
      }
    },
    [onBeforeNavigate],
  );

  const handleRowPress = useCallback(
    (card: LiveCardModel) => {
      hapticLight();
      track(SHARED_EVENTS.LiveSessionCardTapped, {
        surface: 'board_sheet',
        reason: card.reasons[0] ?? null,
        viewerIsMember: card.viewerIsMember,
        participantCount: card.participantCount,
      });
      const openRecord = card.viewerIsMember && card.sessionId === queueSessionIdRef.current;
      void leaveSheetThen(() => {
        if (openRecord) {
          router.navigate('/(tabs)/record');
          return;
        }
        router.push({ pathname: '/join/[sessionId]', params: { sessionId: card.sessionId, source: 'board_sheet' } });
      });
    },
    [leaveSheetThen],
  );

  // Nothing without a live session, which covers the wait for the first answer:
  // a sheet must not jump. Once rows have loaded, a failed poll keeps them on
  // screen rather than blinking the block away.
  if (!hasRows) {
    return null;
  }

  const shown = cards.slice(0, BOARD_LIVE_SESSIONS_MAX_ROWS);
  const hidden = cards.length - shown.length;

  return (
    <View testID="board-live-sessions">
      <Text variant="footnote" color={colors.meta} style={styles.sectionHeader}>
        {t('mobile.liveSessions.board.header')}
      </Text>
      <View style={styles.rows}>
        {shown.map((card) => (
          <BoardLiveSessionRow
            key={card.sessionId}
            card={card}
            nowMs={nowMs}
            viewerUserId={viewerUserId}
            formatGrade={formatGrade}
            onPress={handleRowPress}
          />
        ))}
        {hidden > 0 ? (
          <Text variant="footnote" color={colors.meta} style={styles.more}>
            {t('mobile.liveSessions.board.more', { count: hidden })}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export const BoardLiveSessionsBlock = memo(BoardLiveSessionsBlockComponent);

const styles = StyleSheet.create({
  // Matches the panel's own "This wall" section header.
  sectionHeader: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[2],
  },
  rows: {
    paddingHorizontal: spacing[4],
    gap: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[3],
    borderRadius: borderRadius.lg,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  namesRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shrink: { flexShrink: 1 },
  noShrink: { flexShrink: 0 },
  more: {
    paddingHorizontal: spacing[1],
  },
});
