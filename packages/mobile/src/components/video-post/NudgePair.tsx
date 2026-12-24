import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { EditControl } from '@boardsesh/video-edit';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { formatMoment } from '../video-compare/format-clock';
import { StripArrow } from '../video-compare/StripArrow';

/** A finger on a long video moves seconds at a time, so one tap is a tenth. */
const NUDGE_MS = 100;

type NudgePairProps = {
  control: EditControl;
  name: string;
  atMs: number;
  onNudge: (control: EditControl, byMs: number) => void;
};

/** Where one end of the trim or the cover is, with a small step either way. */
export function NudgePair({ control, name, atMs, onNudge }: NudgePairProps) {
  const { t } = useTranslation('video');
  const nudge = useCallback((byMs: number) => onNudge(control, byMs), [control, onNudge]);
  return (
    <View style={styles.pair}>
      <StripArrow icon="chevron.left" label={t('post.earlier', { name })} by={-NUDGE_MS} onNudge={nudge} />
      {/* The handle on the strip says this out loud. */}
      <View style={styles.words} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <CompareText variant="caption1" color={storyColors.secondaryLabel} numberOfLines={1}>
          {name}
        </CompareText>
        <CompareText variant="footnote" numeric color={storyColors.label} numberOfLines={1}>
          {formatMoment(atMs / 1000)}
        </CompareText>
      </View>
      <StripArrow icon="chevron.right" label={t('post.later', { name })} by={NUDGE_MS} onNudge={nudge} />
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', alignItems: 'center' },
  words: { minWidth: 52, alignItems: 'center' },
});
