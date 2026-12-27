import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { EndingScan } from '../../lib/attempts/use-ending-scan';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { noteHeight } from './review-metrics';

const ACTION_HEIGHT = 44;

type ActionProps = { label: string; disabled: boolean; onPress: () => void };

function ReviewAction({ label, disabled, onPress }: ActionProps) {
  return (
    <PressableSurface
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      style={styles.action}
      testID="review-endings"
    >
      <Text variant="headline" color={disabled ? colors.secondaryLabel : colors.accent}>
        {label}
      </Text>
    </PressableSurface>
  );
}

/** One thing to do and one line about it, as tall before a check as after it. */
export function ReviewEndings({
  scan,
  open,
  single,
  hasOpen,
}: {
  scan: EndingScan;
  open: (id: string) => void;
  single: boolean;
  /** A video still has no label. Without one there are no sends to find, only trims. */
  hasOpen: boolean;
}) {
  const { t } = useTranslation('video');
  const { fontScale } = useWindowDimensions();
  const { running, enabled, checked, total, skipped, likely, uncertain, hints, trims } = scan;
  const singleId = single ? trims?.offered.keys().next().value : undefined;
  const isCut = !!singleId && !!trims?.selected.has(singleId);
  const canApply = singleId ? !isCut : (trims?.remaining ?? 0) > 0;
  const done = !running && checked + skipped === total;
  const start = () => void scan.start();

  const nextStep = (): ActionProps | null => {
    if (running) {
      return { label: t('bulk.stopScan', { checked, total }), disabled: false, onPress: scan.stop };
    }
    if (!done) {
      const find = single ? t('bulk.scanOne') : t('bulk.scan');
      const first = hasOpen ? find : t('bulk.suggestTrims');
      return { label: scan.interrupted ? t('bulk.retryScan') : first, disabled: !enabled, onPress: start };
    }
    // Labels come first, then trims. A row or the player leads to whatever is not up here.
    const likelyId = likely[0]?.id;
    if (hasOpen && likelyId) {
      const label = single ? t('bulk.watchEnding') : t('bulk.watchSends', { count: likely.length });
      return { label, disabled: !enabled, onPress: () => open(likelyId) };
    }
    if (hasOpen && uncertain) {
      return { label: t('bulk.checkFinish'), disabled: !enabled, onPress: () => open(uncertain.id) };
    }
    if (trims && canApply) {
      return {
        label: single ? t('bulk.useTrim') : t('bulk.useTrims', { number: trims.remaining }),
        disabled: !enabled,
        onPress: singleId ? () => trims.choose(singleId, true) : trims.apply,
      };
    }
    if (skipped > 0) {
      return { label: t('bulk.retryScan'), disabled: !enabled, onPress: start };
    }
    if (trims && trims.selected.size > 0) {
      return {
        label: single ? t('bulk.undoTrim') : t('bulk.undoTrims', { number: trims.selected.size }),
        disabled: !enabled,
        onPress: singleId ? () => trims.choose(singleId, false) : trims.clear,
      };
    }
    const replayId = hints.keys().next().value;
    return hasOpen && replayId
      ? { label: t('bulk.watchEnding'), disabled: !enabled, onPress: () => open(replayId) }
      : null;
  };

  const about = (): string | null => {
    if (scan.cooling) {
      return t('bulk.scanCooling', { checked, total });
    }
    if (scan.interrupted) {
      return t('bulk.scanInterrupted', { checked, total });
    }
    if (!done) {
      return hasOpen ? t('bulk.scanNote') : t('bulk.suggestTrimsNote');
    }
    if (skipped > 0) {
      return t('bulk.photosSkipped', { number: skipped });
    }
    if (trims && !canApply && trims.selected.size > 0) {
      return single ? null : t('bulk.previewTrims');
    }
    if (checked === 0) {
      return null;
    }
    if (!hasOpen) {
      return trims ? null : t('bulk.noTrims');
    }
    const previews = [...hints.values()].filter((hint) => hint.loop).length;
    if (previews === 0) {
      return t('bulk.noEndings');
    }
    return single ? t('bulk.endingFound') : t('bulk.endingsFound', { number: previews, total: checked });
  };

  const step = nextStep();
  const note = about();
  if (!step && !note) {
    return null;
  }
  // The line under an action is kept when it says nothing. Without an action there is nothing to keep.
  return (
    <View style={[styles.panel, step && { minHeight: ACTION_HEIGHT + spacing[1] + noteHeight(fontScale) }]}>
      {step ? <ReviewAction {...step} /> : null}
      {note ? (
        <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const ignore = () => {};
/** A check that nobody started, which is how every import arrives. */
export const untouchedScan: EndingScan = {
  running: false,
  isRunning: () => false,
  start: async () => {},
  stop: ignore,
  enabled: true,
  interrupted: false,
  cooling: false,
  trims: undefined,
  hints: new Map(),
  defaults: new Map(),
  likely: [],
  uncertain: undefined,
  checked: 0,
  total: 1,
  skipped: 0,
};

/** The room of the check while there is nothing to check yet: the panel itself, unseen, so the two can't differ. */
export function EndingsRoom() {
  return (
    <View
      style={styles.room}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="endings-room"
    >
      <ReviewEndings scan={untouchedScan} open={ignore} single={false} hasOpen />
    </View>
  );
}

const styles = StyleSheet.create({
  room: { opacity: 0 },
  // In line with the headings above and below it.
  panel: { paddingTop: spacing[1], paddingHorizontal: spacing[1] },
  action: { minHeight: ACTION_HEIGHT, justifyContent: 'center', alignSelf: 'flex-start' },
});
