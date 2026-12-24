import { memo, useCallback, type ReactNode } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import { boardSupportsMirroring } from '@boardsesh/board-config';
import type { ClimbDirection, ClimbLedger } from '@boardsesh/profile-stats';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { LogbookHeadline } from './logbook/LogbookHeadline';
import { LogbookNewestLog, type NewestLogNote, type NewestLogSocial } from './logbook/LogbookNewestLog';
import { LogbookUntried } from './logbook/LogbookUntried';
import { ledgerDayKeys } from './logbook/day-label';
import { formatLogHeadline, formatLogPlace, formatNoteQuestion, formatStoryLine } from './logbook/log-lines';
import {
  canWriteNote,
  isNoteMissing,
  logStatus,
  newestLog,
  noteText,
  type NewestLog as NewestLogEntry,
} from './logbook/logbook-note';
import { useClimbLedger } from './logbook/use-climb-ledger';
import type { LogbookCardActions } from './logbook/use-logbook-note-sheet';
import { ownLogAsClimberLog } from './climbers/climber-log-model';
import { useLocalPendingTicks } from '../../hooks/use-local-ticks';
import { nowMs } from '../../lib/clock';
import { useProfile } from '../../lib/graphql/hooks';
import { useViewportExposure } from '../../lib/offline-nudges/use-viewport-exposure';
import { useAuth } from '../../providers/auth-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

type LogbookSectionProps = {
  climbUuid: string;
  boardName: BoardName;
  layoutId: number;
  /** The angle the board is set to. Its section leads and the line under the verdict covers it. */
  angle: number;
  /** The player shows the climb mirrored. Picks which direction the verdict leads with. */
  isMirrored?: boolean;
  userAscents: number | null | undefined;
  userAttempts: number | null | undefined;
  /** Opens the virtualised full-history sheet: each log's own grade, stars, time and direction. */
  onOpenFullLogbook?: () => void;
  /** The player's note composer, prompt event and Log a try. Without it the card only reads. */
  cardActions?: LogbookCardActions;
};

const STATE_GLYPH_SIZE = 16;

export const LogbookSection = memo(function LogbookSection({
  climbUuid,
  boardName,
  layoutId,
  angle,
  isMirrored = false,
  userAscents,
  userAttempts,
  onOpenFullLogbook,
  cardActions,
}: LogbookSectionProps) {
  const { t } = useTranslation('session');
  const { isAuthenticated } = useAuth();
  const { brandColors, systemColors } = useTheme();
  let shownDirection: ClimbDirection | undefined;
  if (boardSupportsMirroring(boardName, layoutId)) {
    shownDirection = isMirrored ? 'mirror' : 'original';
  }
  const { ledger, hasEntries, fetched, error, offline, retry } = useClimbLedger(
    boardName,
    climbUuid,
    angle,
    shownDirection,
  );
  const { data: pendingTicks = 0 } = useLocalPendingTicks(climbUuid, boardName);

  // A reader with no account has no logbook, so every string below would be a
  // lie about them: `useLogbook` is disabled signed-out (so the ledger is
  // empty), and `userAscents` / `userAttempts` are viewer-scoped and arrive
  // null — which lands squarely on "Had a go? Say how it went." for someone who
  // has no logbook for it to go in. Ahead of every other branch, because the
  // emptiness that reaches them is not the empty state.
  if (!isAuthenticated) {
    return (
      <View style={styles.container}>
        <View style={styles.row}>
          <Icon name="history" size={STATE_GLYPH_SIZE} color={systemColors.secondaryLabel} />
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.flexText}>
            {t('mobile.logbook.signedOut')}
          </Text>
        </View>
      </View>
    );
  }

  // Leads every signed-in branch: a tick still on the phone is the newest thing
  // the climber did here, whatever the rest of the card can or cannot show. The
  // words are in the label colour: the orange glyph is decoration, not the status.
  const pendingRow =
    pendingTicks > 0 ? (
      <View style={styles.row}>
        <Icon name="clock" size={STATE_GLYPH_SIZE} color={brandColors.warning} />
        <Text variant="subheadline" style={styles.flexText}>
          {t('mobile.logbook.pendingSync', { count: pendingTicks })}
        </Text>
      </View>
    ) : null;

  // The fetch for THIS climb has not landed and will not on its own: either it
  // is waiting on signal (offlineFirst pauses it and leaves `error` null), or
  // it failed. Only the first is about signal. A failure with signal (a server
  // error, a rate limit, an expired session) gets a line that says so and a
  // tap to run the fetch again, since nothing else would until the card remounts.
  const historyUnavailable = !fetched && (error !== null || offline);
  let historyLine: ReactNode = null;
  if (historyUnavailable && offline) {
    historyLine = (
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {t('mobile.logbook.offlineEarlier')}
      </Text>
    );
  } else if (historyUnavailable) {
    const retryLabel = t('mobile.logbook.loadFailedRetry');
    historyLine = (
      <PressableSurface
        onPress={retry}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={retryLabel}
        style={styles.retryRow}
      >
        <Icon name="refresh" size={STATE_GLYPH_SIZE} color={systemColors.secondaryLabel} />
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.flexText}>
          {retryLabel}
        </Text>
      </PressableSurface>
    );
  }

  const newest = hasEntries ? newestLog(ledger) : null;
  if (newest) {
    return (
      <View style={styles.container}>
        {pendingRow}
        <NewestLog
          climbUuid={climbUuid}
          newest={newest}
          ledger={ledger}
          complete={fetched}
          onOpenFullLogbook={onOpenFullLogbook}
          cardActions={cardActions}
        />
        {/* What is on the phone (an optimistic or cached tick, or the synced
            rows shown while the fetch is in flight) is not the whole history
            until this climb's fetch lands. */}
        {historyLine}
      </View>
    );
  }

  // The denormalised counts on the climb payload: all the card can say about a
  // climb whose logs it does not hold.
  const sends = userAscents ?? 0;
  const attempts = userAttempts ?? 0;
  let countSummary: ReactNode = null;
  if (sends > 0 || attempts > 0) {
    const sendsLabel = t('mobile.logbook.sendCount', { count: sends });
    const attemptsLabel = t('mobile.logbook.attemptCount', { count: attempts });
    let summaryText: string;
    if (sends > 0 && attempts > 0) {
      summaryText = t('mobile.logbook.summarySendsAndAttempts', { sends: sendsLabel, attempts: attemptsLabel });
    } else if (sends > 0) {
      summaryText = sendsLabel;
    } else {
      summaryText = t('mobile.logbook.summaryAttemptsNoSend', { attempts: attemptsLabel });
    }
    countSummary = <LogbookHeadline status={sends > 0 ? 'send' : 'attempt'} text={summaryText} />;
  }

  // No history from the server and no logs on the phone. Never the untried state: the climber
  // may well have logged this, the card just cannot know.
  if (historyUnavailable) {
    return (
      <View style={styles.container}>
        {pendingRow}
        {countSummary}
        {historyLine}
      </View>
    );
  }

  // Guard the fetch so neither fallback below flashes before entries land. The
  // ticks synced to the phone fill the card meanwhile (`useClimbLedger`); this
  // is what is left when there are none, or the phone may not serve them.
  if (!fetched) {
    return (
      <View style={styles.container}>
        {pendingRow}
        <View style={styles.row}>
          <ActivityIndicator size="small" color={systemColors.secondaryLabel} />
        </View>
      </View>
    );
  }

  if (countSummary) {
    return (
      <View style={styles.container}>
        {pendingRow}
        {countSummary}
      </View>
    );
  }

  // A tick still on the phone means the climber has had a go: the waiting line
  // says so, and asking would not be true.
  return <View style={styles.container}>{pendingRow ?? <LogbookUntried onLogTry={cardActions?.onLogTry} />}</View>;
});

/**
 * The newest log and what is asked of it. Only the newest: this card renders
 * inside the play drawer's plain ScrollView, where rows from a growable list
 * would all mount up front (docs/mobile/react-native-performance.md section 2).
 * Every other log is in the virtualised full logbook.
 */
function NewestLog({
  climbUuid,
  newest: { entry, count },
  ledger,
  complete,
  onOpenFullLogbook,
  cardActions,
}: {
  climbUuid: string;
  newest: NewestLogEntry;
  ledger: ClimbLedger<LogbookEntry>;
  /** The climb's whole history has loaded, so `count` is every log. */
  complete: boolean;
  onOpenFullLogbook?: () => void;
  cardActions?: LogbookCardActions;
}) {
  const { t } = useTranslation('session');
  const { data: profile } = useProfile();
  const status = logStatus(entry);
  const note = noteText(entry);
  const showsGap = cardActions !== undefined && isNoteMissing(entry);

  const reportSeen = useCallback(() => cardActions?.onNotePromptSeen(entry), [cardActions, entry]);
  const { viewRef, onLayout } = useViewportExposure(showsGap, reportSeen);
  const writeNote = useCallback(() => cardActions?.onWriteNote(entry), [cardActions, entry]);
  const answerPrompt = useCallback(() => {
    // A tap is proof enough that the question was on screen.
    reportSeen();
    writeNote();
  }, [reportSeen, writeNote]);

  const resolveNote = (): NewestLogNote => {
    if (note !== null) {
      return { kind: 'note', text: note, onPress: cardActions && canWriteNote(entry) ? writeNote : undefined };
    }
    if (showsGap) {
      return { kind: 'gap', question: formatNoteQuestion(status, t), onPress: answerPrompt, viewRef, onLayout };
    }
    return { kind: 'none' };
  };

  const resolveSocial = (): NewestLogSocial | null => {
    const onOpenThread = cardActions?.onOpenThread;
    if (!onOpenThread || !profile || (entry.upvotes <= 0 && entry.commentCount <= 0)) {
      return null;
    }
    const label = [
      entry.upvotes > 0 ? t('mobile.climberLogs.likeCount', { count: entry.upvotes }) : null,
      entry.commentCount > 0 ? t('mobile.climberLogs.replyCount', { count: entry.commentCount }) : null,
    ]
      .filter((part) => part !== null)
      .join(' · ');
    return {
      label,
      accessibilityLabel: t('mobile.climberLogs.thread.openOwnA11y', { summary: label }),
      onPress: () =>
        onOpenThread(
          ownLogAsClimberLog(entry, {
            id: profile.id,
            displayName: profile.displayName ?? null,
            avatarUrl: profile.avatarUrl ?? null,
          }),
          climbUuid,
        ),
    };
  };

  // Read on every render rather than memoised, so the labels cannot go stale
  // across midnight.
  const dayKeys = ledgerDayKeys(nowMs());
  const story = formatStoryLine(ledger, entry, dayKeys, t);
  const resolveSeeAllLabel = () => {
    if (!complete) {
      return t('mobile.logbook.seeFullLogbookPlain');
    }
    return count === 1 ? t('mobile.logbook.seeYourLog') : t('mobile.logbook.seeAllLogs', { count });
  };
  return (
    <LogbookNewestLog
      climberName={profile?.displayName ?? null}
      avatarUrl={profile?.avatarUrl ?? null}
      status={status}
      result={formatLogHeadline(entry, story, t)}
      place={formatLogPlace(entry, dayKeys, t)}
      story={story}
      note={resolveNote()}
      social={resolveSocial()}
      seeAll={onOpenFullLogbook ? { label: resolveSeeAllLabel(), onPress: onOpenFullLogbook } : null}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing[3],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  retryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
  },
  flexText: {
    flex: 1,
  },
});
