import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { EndingScan } from '../../lib/attempts/use-ending-scan';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

export function ReviewEndings({ scan, open }: { scan: EndingScan; open: (id: string) => void }) {
  const { t } = useTranslation('video');
  const { running, enabled, checked, total, likely, uncertain, hints } = scan;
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
        <PressableSurface
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={act}
          disabled={!enabled && !running}
          feedback="opacity"
          style={styles.action}
          testID="review-endings"
        >
          <Text variant="headline" color={enabled || running ? colors.accent : colors.secondaryLabel}>
            {label}
          </Text>
        </PressableSurface>
      ) : null}
      <Text variant="footnote" color={colors.secondaryLabel} accessibilityLiveRegion="polite">
        {note}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingTop: spacing[1] },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
