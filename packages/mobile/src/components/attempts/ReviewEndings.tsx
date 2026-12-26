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

export function ReviewEndings({ scan, open }: { scan: EndingScan; open: (id: string) => void }) {
  const { t } = useTranslation('video');
  const { running, enabled, checked, total, likely, uncertain, hints, trims } = scan;
  const done = checked === total;
  const first = likely[0];
  const next = first?.id ?? uncertain?.id ?? hints.keys().next().value;
  let label = t('bulk.scan');
  if (running) {
    label = t('bulk.stopScan', { checked, total });
  } else if (scan.interrupted) {
    label = t('bulk.retryScan');
  } else if (done && first) {
    label = t('bulk.watchSends', { number: likely.length });
  } else if (done) {
    label = uncertain ? t('bulk.checkFinish') : t('bulk.watchEnding');
  }
  let note = t('bulk.scanNote');
  if (scan.interrupted) {
    note = t('bulk.scanInterrupted', { checked, total });
  } else if (done && !running) {
    const previews = [...hints.values()].filter((hint) => hint.loop).length;
    note = previews ? t('bulk.endingsFound', { number: previews, total }) : t('bulk.noEndings');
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
      {!done || next ? (
        <ReviewAction label={label} onPress={act} disabled={!enabled && !running} testID="review-endings" />
      ) : null}
      {total > 0 ? (
        <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {trims && !running && trims.count > trims.selected.size ? (
        <ReviewAction label={t('bulk.useTrims', { number: trims.count })} disabled={!enabled} onPress={trims.apply} />
      ) : null}
      {trims && trims.selected.size > 0 ? (
        <>
          <ReviewAction
            label={t('bulk.undoTrims', { number: trims.selected.size })}
            disabled={!enabled || running}
            onPress={trims.clear}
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
