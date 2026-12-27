import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { EndingScan } from '../../lib/attempts/use-ending-scan';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type ActionProps = { label: string; disabled: boolean; onPress: () => void; testID?: string };

function ReviewAction({ label, disabled, onPress, testID }: ActionProps) {
  return (
    <PressableSurface
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      style={styles.action}
      testID={testID}
    >
      <Text variant="headline" color={disabled ? colors.secondaryLabel : colors.accent}>
        {label}
      </Text>
    </PressableSurface>
  );
}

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
  const { running, enabled, checked, total, skipped, likely, uncertain, hints, trims } = scan;
  const singleId = single ? trims?.offered.keys().next().value : undefined;
  const showingCut = !!singleId && trims?.selected.has(singleId);
  const canApply = singleId ? !showingCut : (trims?.remaining ?? 0) > 0;
  const done = !running && checked + skipped === total;
  // With every label there, a finished check only leads to its trims.
  const isShown = hasOpen || !done || showingCut;
  const showNote = total > 0 && (!done || checked > 0) && !showingCut && (hasOpen || !done || !trims);
  const first = likely[0];
  // An opening cut can be played even when there was no finish to replay.
  const next = showingCut && total > 0 ? singleId : (first?.id ?? uncertain?.id ?? hints.keys().next().value);
  let label = single ? t('bulk.scanOne') : t('bulk.scan');
  if (!hasOpen) {
    label = t('bulk.suggestTrims');
  }
  if (running) {
    label = t('bulk.stopScan', { checked, total });
  } else if (scan.interrupted) {
    label = t('bulk.retryScan');
  } else if (done && showingCut) {
    label = t('compare.play');
  } else if (done && first) {
    label = single ? t('bulk.watchEnding') : t('bulk.watchSends', { count: likely.length });
  } else if (done) {
    label = uncertain ? t('bulk.checkFinish') : t('bulk.watchEnding');
  }
  let note = hasOpen ? t('bulk.scanNote') : t('bulk.suggestTrimsNote');
  if (scan.cooling) {
    note = t('bulk.scanCooling', { checked, total });
  } else if (scan.interrupted) {
    note = t('bulk.scanInterrupted', { checked, total });
  } else if (done && !hasOpen) {
    note = t('bulk.noTrims');
  } else if (done) {
    const previews = [...hints.values()].filter((hint) => hint.loop).length;
    note = previews ? t('bulk.endingsFound', { number: previews, total: checked }) : t('bulk.noEndings');
    if (previews && single) {
      note = t('bulk.endingFound');
    }
  }
  const act = () => {
    if (running) {
      scan.stop();
    } else if (next && done) {
      open(next);
    } else {
      void scan.start();
    }
  };
  return (
    <View style={styles.panel}>
      {isShown && (!done || next) ? (
        <ReviewAction label={label} onPress={act} disabled={!enabled && !running} testID="review-endings" />
      ) : null}
      {showNote ? (
        <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {skipped > 0 && !running ? (
        <>
          <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
            {t('bulk.photosSkipped', { number: skipped })}
          </Text>
          {done ? (
            <ReviewAction label={t('bulk.retryScan')} disabled={!enabled} onPress={() => void scan.start()} />
          ) : null}
        </>
      ) : null}
      {trims && !running && canApply ? (
        <ReviewAction
          label={single ? t('bulk.useTrim') : t('bulk.useTrims', { number: trims.remaining })}
          disabled={!enabled}
          onPress={singleId ? () => trims.choose(singleId, true) : trims.apply}
        />
      ) : null}
      {trims && trims.selected.size > 0 ? (
        <>
          <ReviewAction
            label={single ? t('bulk.undoTrim') : t('bulk.undoTrims', { number: trims.selected.size })}
            disabled={!enabled || running}
            onPress={singleId ? () => trims.choose(singleId, false) : trims.clear}
          />
          <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
            {t('bulk.previewTrims')}
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingTop: spacing[1] },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
