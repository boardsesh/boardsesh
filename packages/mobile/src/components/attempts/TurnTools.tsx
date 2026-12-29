import { withAlpha } from '@boardsesh/velvet-tokens';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SheetTopBarTrailingButton } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { formatMoment } from '../video-compare/format-clock';
import type { PageParts } from '../video-player/FeedPage';
import type { TurnCuts } from './use-turn-cuts';

/** The part of the screen that the buttons get. The video has the rest, and what doesn't fit scrolls. */
const TOOLS = 0.44;

type TurnToolsProps = {
  cuts: TurnCuts;
  /** Why the phone could not look for breaks. */
  error?: 'cooling' | 'failed';
  /** Some parts are in review already. */
  hasAdded: boolean;
  /** Adding them stopped halfway. */
  hasFailed: boolean;
  /** Wait for a playable preview on the same timeline before splitting, selecting or copying. */
  canSplit: boolean;
  onSplit: () => void;
  onRetry: () => void;
  onCopy: () => void;
};

/** The buttons of Find tries, under the video. */
export function TurnTools({ cuts, error, hasAdded, hasFailed, canSplit, onSplit, onRetry, onCopy }: TurnToolsProps) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const { hasCuts, current, chosen, isSelected, isAdded, onPrevious, onNext, onPart, onBefore, onAfter } = cuts;
  const { onJoin, onReset } = cuts;
  const time = formatMoment(current.startMs / 1000) + ' – ' + formatMoment(current.endMs / 1000);
  const select = isSelected ? t('turns.selected') : t('turns.select');
  const instructions = error ? t('turns.manual') : t('turns.none');
  const skipsAhead = cuts.openingAt > 0 && !cuts.loop && cuts.pausedAt === undefined;
  const review = skipsAhead ? t('turns.previewHint') : t('turns.found');
  if (!hasCuts && current.endMs < 2000) {
    return (
      <Text accessibilityRole="alert" color={colors.secondaryLabel}>
        {t('turns.short')}
      </Text>
    );
  }
  return (
    <ScrollView
      alwaysBounceVertical={false}
      // On to the edge of the screen: a page stops at the phone's own strip.
      style={[styles.tools, { marginBottom: -bottom }]}
      contentContainerStyle={[styles.editor, { paddingBottom: spacing[4] + bottom }]}
      testID="turn-tools"
    >
      <View style={styles.row}>
        <Text color={colors.label} variant="headline" accessibilityLiveRegion="polite">
          {t('turns.part', { index: cuts.index + 1, total: cuts.total })}
        </Text>
        <Text color={colors.secondaryLabel} variant="subheadline">
          {time}
        </Text>
      </View>
      {hasCuts ? (
        <View style={styles.row}>
          <Button
            size="small"
            variant="text"
            title={t('turns.previous')}
            disabled={!onPrevious}
            onPress={() => onPrevious?.()}
          />
          <Button
            size="small"
            variant={isSelected ? 'filled' : 'tonal'}
            title={isAdded ? t('turns.copied') : select}
            disabled={isAdded || !canSplit}
            onPress={cuts.onToggle}
            testID="turn-select"
          />
          <Button size="small" variant="text" title={t('turns.next')} disabled={!onNext} onPress={() => onNext?.()} />
        </View>
      ) : null}
      {onBefore && onAfter ? (
        <View style={styles.row}>
          <Button size="small" variant="tonal" title={t('turns.before')} onPress={onBefore} />
          <Button size="small" variant="tonal" title={t('turns.after')} onPress={onAfter} />
          {onPart ? <Button size="small" variant="text" title={t('turns.preview')} onPress={onPart} /> : null}
        </View>
      ) : null}
      {error && !hasCuts && !hasAdded ? (
        <>
          <Text color={colors.secondaryLabel} accessibilityRole="alert">
            {error === 'cooling' ? t('turns.cooling') : t('turns.failed')}
          </Text>
          <Button variant="tonal" title={t('turns.retry')} onPress={onRetry} />
        </>
      ) : null}
      <Text color={colors.secondaryLabel} variant="footnote">
        {hasCuts ? review : instructions}
      </Text>
      <View style={styles.row}>
        <Button variant="text" title={t('turns.split')} disabled={!canSplit} onPress={onSplit} testID="turn-split" />
        {onJoin ? <Button variant="text" title={t('turns.join')} onPress={onJoin} /> : null}
        {onReset && !error ? <Button variant="text" title={t('turns.reset')} onPress={onReset} /> : null}
      </View>
      {cuts.isTooShort ? (
        <Text color={colors.error} accessibilityRole="alert">
          {t('turns.short')}
        </Text>
      ) : null}
      {hasFailed ? (
        <Text color={colors.error} accessibilityRole="alert">
          {t('turns.copyFailed')}
        </Text>
      ) : null}
      {hasCuts ? (
        <Button
          title={t('turns.copy', { number: chosen.length })}
          disabled={!chosen.length || !canSplit}
          onPress={onCopy}
          testID="turn-copy"
        />
      ) : null}
      <Text variant="footnote" color={colors.secondaryLabel}>
        {t('turns.original')}
      </Text>
    </ScrollView>
  );
}

type TurnPageParts = Omit<PageParts, 'size' | 'crop' | 'still'>;
type TurnPageOptions = TurnToolsProps & {
  onBack: () => void;
  /** To the parts that were added. */
  onReview: () => void;
};

/** What is on the page of Find tries: its name or the way to the new clips on top, and the buttons at the bottom. */
export function useTurnParts({ onBack, onReview, ...tools }: TurnPageOptions): TurnPageParts {
  const { t } = useTranslation('video');
  const { height } = useWindowDimensions();
  const { cuts, hasAdded } = tools;
  const top = useMemo(
    () => ({
      leading: 'back' as const,
      title: hasAdded ? undefined : t('turns.find'),
      after: hasAdded ? (
        <SheetTopBarTrailingButton kind="forward" label={t('turns.review')} prominent onPress={onReview} />
      ) : null,
    }),
    [t, hasAdded, onReview],
  );
  return {
    label: t('turns.part', { index: cuts.index + 1, total: cuts.total }),
    names: null,
    rail: null,
    isRailHidden: true,
    menu: [],
    onClose: onBack,
    top,
    under: { height: Math.round(height * TOOLS), node: <TurnTools {...tools} /> },
    part: cuts.loop,
    // Nothing to hear says where a try starts.
    sound: null,
    like: null,
  };
}

const styles = StyleSheet.create({
  // The picture behind the video can be of a white wall.
  // The time under the line goes into the air above it.
  tools: { flex: 1, marginTop: spacing[3], backgroundColor: withAlpha(colors.ground, 0.84) },
  editor: { flexGrow: 1, padding: spacing[4], gap: spacing[2] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
});
