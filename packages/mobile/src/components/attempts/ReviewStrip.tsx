import { memo, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View, type ListRenderItemInfo } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';

type Props = {
  archive: Archive;
  clips: readonly ReviewClip[];
  currentId: string;
  onChoose: (id: string) => void;
  disabled: boolean;
  compact?: boolean;
  vertical?: boolean;
};

const railWidth = spacing[16];
const railStep = 78;
const stripStep = 56;
const key = (clip: ReviewClip) => clip.id;
const layoutFor = (length: number) => (_clips: ArrayLike<ReviewClip> | null | undefined, index: number) => ({
  length,
  offset: index * length,
  index,
});
const railLayout = layoutFor(railStep);
const stripLayout = layoutFor(stripStep);

/** A bounded window of local posters. AttemptStill shares one serial decoder with the logbook. */
export const ReviewStrip = memo(function ReviewStrip({
  archive,
  clips,
  currentId,
  onChoose,
  disabled,
  compact,
  vertical = false,
}: Props) {
  const { t } = useTranslation('video');
  const { brandColors } = useTheme();
  const list = useRef<FlatList<ReviewClip>>(null);
  const selected = clips.findIndex((clip) => clip.id === currentId);
  const center = useCallback(() => {
    if (selected >= 0) {
      list.current?.scrollToIndex({ index: selected, animated: false, viewPosition: 0.5 });
    }
  }, [selected]);
  useEffect(center, [center]);
  const render = useCallback(
    ({ item, index }: ListRenderItemInfo<ReviewClip>) => {
      const current = item.id === currentId;
      const sent = item.outcome === 'send';
      const verdict = sent ? t('bulk.ascent') : t('bulk.attempt');
      const outcome = item.outcome ? verdict : t('bulk.unreviewed');
      const status = item.missing ? t('attempts.missing') : outcome;
      // An outcome alone still needs a destination before it can be saved.
      const needsClimb = !item.missing && item.outcome !== null && !item.project;
      const project = needsClimb ? t('bulk.choose') : item.project?.climbName;
      const reviewed = !!item.outcome && !!item.project && !item.missing;
      const resultIcon = sent ? 'tick.fill' : 'refresh';
      const position = t('bulk.position', { index: index + 1, total: clips.length });
      const poster = vertical ? styles.portrait : styles.square;
      return (
        <PressableSurface
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={[position, status, project].filter(Boolean).join(', ')}
          accessibilityState={{ selected: current, disabled }}
          disabled={disabled}
          onPress={() => {
            if (!current && archive.current()) {
              onChoose(item.id);
            }
          }}
          style={[styles.tile, vertical ? styles.railTile : styles.stripTile]}
        >
          <View style={[styles.ring, current && styles.current]}>
            {item.missing ? (
              <View style={[poster, styles.missing]}>
                <Icon name="error" size={22} color={storyColors.error} maxFontSizeMultiplier={1} />
              </View>
            ) : (
              <AttemptStill
                archive={archive}
                attempt={{
                  id: item.id,
                  local: true,
                  durationMs: item.durationMs,
                  coverMs: Math.floor(item.durationMs / 2),
                }}
                style={[poster, reviewed && !current && styles.reviewed]}
                compact
              />
            )}
            {item.outcome && !item.missing ? (
              <View style={styles.result}>
                <Icon
                  name={needsClimb ? 'help' : resultIcon}
                  size={sent && reviewed ? 18 : 14}
                  color={sent && reviewed ? brandColors.success : storyColors.label}
                  maxFontSizeMultiplier={1}
                />
              </View>
            ) : null}
          </View>
        </PressableSurface>
      );
    },
    [archive, brandColors.success, clips.length, currentId, disabled, onChoose, t, vertical],
  );

  if (!archive.current()) {
    return null;
  }
  return (
    <FlatList
      key={vertical ? 'rail' : 'strip'}
      horizontal={!vertical}
      ref={list}
      data={clips}
      style={[styles.list, vertical ? styles.rail : styles.strip, !vertical && compact && styles.compact]}
      contentContainerStyle={styles.posters}
      keyExtractor={key}
      renderItem={render}
      getItemLayout={vertical ? railLayout : stripLayout}
      onLayout={center}
      initialScrollIndex={Math.max(0, selected)}
      initialNumToRender={8}
      maxToRenderPerBatch={5}
      windowSize={3}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    />
  );
});

const styles = StyleSheet.create({
  list: { flexGrow: 0, flexShrink: 0, alignSelf: 'stretch' },
  rail: { width: railWidth },
  strip: { height: 64 },
  compact: { height: 52 },
  posters: { flexGrow: 1, justifyContent: 'center' },
  tile: { justifyContent: 'center', alignItems: 'center' },
  railTile: { width: railWidth, height: railStep },
  stripTile: { width: stripStep, height: '100%' },
  portrait: { width: 52, height: 64, borderRadius: borderRadius.md },
  square: { width: 44, height: 44, borderRadius: borderRadius.md },
  ring: { padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: borderRadius.lg },
  current: { borderColor: storyColors.accent },
  missing: { alignItems: 'center', justifyContent: 'center', backgroundColor: storyColors.card },
  reviewed: { opacity: 0.65 },
  result: {
    position: 'absolute',
    bottom: spacing[1],
    right: spacing[1],
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: borderRadius.full,
    backgroundColor: storyColors.ground,
  },
});
