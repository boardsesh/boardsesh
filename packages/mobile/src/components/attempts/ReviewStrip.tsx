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
};

const width = 56;
const key = (clip: ReviewClip) => clip.id;
const layout = (_clips: ArrayLike<ReviewClip> | null | undefined, index: number) => ({
  length: width,
  offset: index * width,
  index,
});

/** A bounded window of local posters. AttemptStill shares one serial decoder with the logbook. */
export const ReviewStrip = memo(function ReviewStrip({
  archive,
  clips,
  currentId,
  onChoose,
  disabled,
  compact,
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
      const resultIcon = sent ? 'tick.fill' : 'ascent.attempt';
      const position = t('bulk.position', { index: index + 1, total: clips.length });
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
          style={styles.tile}
        >
          <View style={[styles.ring, current && styles.current]}>
            <AttemptStill
              archive={archive}
              attempt={{
                id: item.id,
                local: !item.missing,
                durationMs: item.durationMs,
                coverMs: Math.floor(item.durationMs / 2),
              }}
              compact
            />
            {item.outcome && !item.missing ? (
              <View style={styles.result}>
                <Icon
                  name={needsClimb ? 'help' : resultIcon}
                  size={18}
                  color={sent && !needsClimb ? brandColors.success : storyColors.label}
                  maxFontSizeMultiplier={1}
                />
              </View>
            ) : null}
          </View>
        </PressableSurface>
      );
    },
    [archive, brandColors.success, clips.length, currentId, disabled, onChoose, t],
  );

  if (!archive.current()) {
    return null;
  }
  return (
    <FlatList
      horizontal
      ref={list}
      data={clips}
      style={[styles.list, compact && styles.compact]}
      keyExtractor={key}
      renderItem={render}
      getItemLayout={layout}
      onLayout={center}
      initialScrollIndex={Math.max(0, selected)}
      initialNumToRender={8}
      maxToRenderPerBatch={5}
      windowSize={3}
      showsHorizontalScrollIndicator={false}
    />
  );
});

const styles = StyleSheet.create({
  list: { flexGrow: 0, flexShrink: 0, height: 64 },
  compact: { height: 52 },
  tile: { width, justifyContent: 'center', alignItems: 'center' },
  ring: { padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: borderRadius.lg },
  current: { borderColor: storyColors.accent },
  result: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    padding: spacing[1] / 2,
    borderRadius: borderRadius.full,
    backgroundColor: storyColors.ground,
  },
});
