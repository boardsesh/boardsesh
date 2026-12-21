import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { PadEntrant, PadTapRow } from '../../lib/comps/comp-judge-pad-model';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { useCompRowMenu } from '../comp-setup/CompRowMenu';

// The pieces of the judge pad: lives as discs, the climber up now, the queue
// behind them, the waiting banner and one row of the tap history.

type CompsT = TFunction<'comps'>;

/** A climber's name, or "Climber 7" when the snapshot has none. */
export function padName(t: CompsT, entrant: { name: string | null; runningOrder: number | null }): string {
  return entrant.name ?? t('pad.climber', { number: entrant.runningOrder ?? '?' });
}

/** "Climb 3 · Name", or "Climb 3" when the catalogue has no name for it. */
export function climbLabel(t: CompsT, climb: { position: number; name: string | null }): string {
  return climb.name
    ? t('console.climbNamed', { position: climb.position, name: climb.name })
    : t('console.climb', { position: climb.position });
}

const DISC_SIZE = 18;

/** Filled discs for lives left, hollow for lives lost. Read as one sentence. */
export const LivesDiscs = memo(function LivesDiscs({ livesLeft, lives }: { livesLeft: number; lives: number }) {
  const { t } = useTranslation('comps');
  const { brandColors, systemColors } = useTheme();
  const discs = Array.from({ length: Math.max(lives, livesLeft) }, (_, index) => index < livesLeft);
  return (
    <View
      style={styles.discs}
      accessible
      accessibilityLabel={t('pad.livesLeft', { count: livesLeft, total: lives })}
      testID="judge-pad-lives"
    >
      {discs.map((filled, index) => (
        <View
          // Discs never reorder: the index is the identity.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          style={[
            styles.disc,
            filled
              ? { backgroundColor: brandColors.primary, borderColor: brandColors.primary }
              : { borderColor: systemColors.tertiaryLabel },
          ]}
        />
      ))}
    </View>
  );
});

type UpNowCardProps = {
  entrant: PadEntrant | null;
  /** Shown instead of a climber when nobody can be scored. */
  emptyLine: string;
  onWithdraw: (entrant: PadEntrant) => void;
};

/** Who is on the wall: name, lives, attempts on this climb, and Withdraw behind ⋯. */
export const UpNowCard = memo(function UpNowCard({ entrant, emptyLine, onWithdraw }: UpNowCardProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const name = entrant ? padName(t, entrant) : '';
  const items = useMemo(
    () => (entrant ? [{ key: 'withdraw' as const, label: t('pad.withdraw', { name }), destructive: true }] : []),
    [entrant, name, t],
  );
  const select = useCallback(() => {
    if (entrant) {
      onWithdraw(entrant);
    }
  }, [entrant, onWithdraw]);
  const menu = useCompRowMenu(items, select, t('pad.withdrawMenu', { name }));
  return (
    <View style={[styles.card, { backgroundColor: systemColors.secondaryBackground }]} testID="judge-pad-up-now">
      <View style={styles.cardHeader}>
        <Text variant="footnote" tone="secondary" accessibilityRole="header">
          {t('pad.upNow')}
        </Text>
        {menu.accessory}
      </View>
      {entrant ? (
        <View
          style={styles.cardBody}
          accessibilityActions={menu.accessibilityActions}
          onAccessibilityAction={menu.onAccessibilityAction}
        >
          <Text variant="largeTitle" numberOfLines={2} testID="judge-pad-up-now-name">
            {name}
          </Text>
          <View style={styles.livesRow}>
            <LivesDiscs livesLeft={entrant.livesLeft} lives={entrant.lives} />
            {entrant.livesLeft === 1 ? <StatusPill label={t('pad.lastLife')} tone="warning" /> : null}
          </View>
          <Text variant="subheadline" tone="secondary">
            {t('pad.attempts', { count: entrant.goes })}
          </Text>
        </View>
      ) : (
        <Text variant="body" tone="secondary" style={styles.cardBody}>
          {emptyLine}
        </Text>
      )}
    </View>
  );
});

/** The climbers behind the one up now, in the order they go. */
export const UpNextList = memo(function UpNextList({ entrants }: { entrants: readonly PadEntrant[] }) {
  const { t } = useTranslation('comps');
  if (entrants.length === 0) {
    return null;
  }
  return (
    <View style={styles.upNext} accessible accessibilityRole="text">
      <Text variant="footnote" tone="secondary">
        {t('pad.upNext')}
      </Text>
      <Text variant="body" numberOfLines={2}>
        {entrants.map((entrant) => padName(t, entrant)).join(', ')}
      </Text>
    </View>
  );
});

type WaitingBannerProps = {
  count: number;
  blocked: boolean;
  onRetry: () => void;
  onDiscard: () => void;
};

/** "3 taps waiting to send"; when the server refuses them, why, Try again and Discard. */
export const WaitingBanner = memo(function WaitingBanner({ count, blocked, onRetry, onDiscard }: WaitingBannerProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  if (count === 0) {
    return null;
  }
  return (
    <View
      style={[styles.banner, { backgroundColor: systemColors.secondaryBackground }]}
      accessibilityLiveRegion="polite"
      testID="judge-pad-waiting"
    >
      <Text variant="subheadline" emphasized>
        {t('pad.waiting', { count })}
      </Text>
      {blocked ? (
        <>
          <Text variant="footnote" tone="secondary">
            {t('pad.blocked')}
          </Text>
          <View style={styles.bannerActions}>
            <Button title={t('pad.discard')} variant="text" size="small" onPress={onDiscard} />
            <Button title={t('pad.tryAgain')} variant="tonal" size="small" onPress={onRetry} />
          </View>
        </>
      ) : null}
    </View>
  );
});

const REASON_KEYS = new Set([
  'already_topped',
  'entrant_out',
  'rung_not_active',
  'rung_not_reached',
  'category_closed',
  'below_start_rung',
]);

function reasonText(t: CompsT, reason: string | null): string {
  // i18n-keep comps.pad.reason.already_topped
  // i18n-keep comps.pad.reason.entrant_out
  // i18n-keep comps.pad.reason.rung_not_active
  // i18n-keep comps.pad.reason.rung_not_reached
  // i18n-keep comps.pad.reason.category_closed
  // i18n-keep comps.pad.reason.below_start_rung
  return reason && REASON_KEYS.has(reason) ? t(`pad.reason.${reason}`) : t('pad.reason.other');
}

type TapRowProps = {
  row: PadTapRow;
  onUndo: (row: PadTapRow) => void;
};

/** One of this phone's taps: what, who, which climb, what became of it, and Undo while it can be undone. */
export const TapRow = memo(function TapRow({ row, onUndo }: TapRowProps) {
  const { t } = useTranslation('comps');
  const name = padName(t, row);
  // i18n-keep comps.pad.tapped.fall
  // i18n-keep comps.pad.tapped.top
  // i18n-keep comps.pad.tapped.withdraw
  const what = t(`pad.tapped.${row.kind}`, { name });
  // i18n-keep comps.pad.state.waiting
  // i18n-keep comps.pad.state.counted
  // i18n-keep comps.pad.state.refused
  // i18n-keep comps.pad.state.discarded
  // i18n-keep comps.pad.state.undone
  const state = t(`pad.state.${row.state}`);
  const detail = [
    row.climbPosition !== null ? t('pad.tapLine', { position: row.climbPosition }) : null,
    row.state === 'refused' ? `${state}: ${reasonText(t, row.reason)}` : state,
  ]
    .filter((part) => part !== null)
    .join(' · ');
  const undo = useCallback(() => onUndo(row), [onUndo, row]);
  return (
    <View style={styles.tapRow} testID={`judge-pad-tap-${row.id}`}>
      <View style={styles.tapText} accessible>
        <Text variant="body" style={row.state === 'undone' ? styles.struck : undefined}>
          {what}
        </Text>
        <Text variant="footnote" tone="secondary">
          {detail}
        </Text>
      </View>
      {row.canUndo ? (
        <Button
          title={t('pad.undo')}
          variant="text"
          size="small"
          onPress={undo}
          accessibilityLabel={t('pad.undoLabel', { what })}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  discs: { flexDirection: 'row', gap: spacing[2], alignItems: 'center' },
  disc: { width: DISC_SIZE, height: DISC_SIZE, borderRadius: DISC_SIZE / 2, borderWidth: 2 },
  card: { borderRadius: borderRadius.lg, padding: spacing[4], gap: spacing[2] },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 28 },
  cardBody: { gap: spacing[2] },
  livesRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  upNext: { gap: spacing[1], paddingHorizontal: spacing[1] },
  banner: { borderRadius: borderRadius.lg, padding: spacing[3], gap: spacing[1] },
  bannerActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing[2] },
  tapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[4],
  },
  tapText: { flex: 1, gap: 2 },
  struck: { textDecorationLine: 'line-through' },
});
