import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View, type ListRenderItemInfo } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { Archive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';
import { reviewStill } from './review-still';

type Props = {
  archive: Archive;
  readings: readonly ReadClip[];
  currentId: string;
  onChoose: (id: string) => void;
  disabled: boolean;
  compact?: boolean;
  vertical?: boolean;
};

const railWidth = spacing[16];
const railStep = 78;
const stripStep = 56;
const key = ({ clip }: ReadClip) => clip.id;
const layoutFor = (length: number) => (_rows: ArrayLike<ReadClip> | null | undefined, index: number) => ({
  length,
  offset: index * length,
  index,
});
const railLayout = layoutFor(railStep);
const stripLayout = layoutFor(stripStep);

// Keep the spoken total current without replacing renderItem when clips are filed.
const ReviewCount = createContext(0);

type TileProps = Pick<Props, 'archive' | 'onChoose' | 'disabled' | 'vertical'> &
  Pick<ReviewClip, 'id' | 'durationMs' | 'missing' | 'link' | 'version' | 'outcome'> & {
    /** One Save takes it. */
    reviewed: boolean;
    climbName?: string;
    index: number;
    current: boolean;
  };

const ReviewTile = memo(function ReviewTile({
  archive,
  onChoose,
  disabled,
  vertical,
  id,
  durationMs,
  missing,
  link,
  version,
  outcome,
  climbName,
  reviewed,
  index,
  current,
}: TileProps) {
  const { t } = useTranslation('video');
  const { brandColors } = useTheme();
  const total = useContext(ReviewCount);
  const sent = outcome === 'send';
  const verdict = sent ? t('bulk.ascent') : t('bulk.attempt');
  const label = outcome ? verdict : t('bulk.unreviewed');
  const status = missing ? t('attempts.missing') : label;
  // An outcome alone still needs a destination before it can be saved.
  const needsClimb = !missing && outcome !== null && climbName === undefined;
  const project = needsClimb ? t('bulk.choose') : climbName;
  const resultIcon = sent ? 'tick.fill' : ASCENT_STATUS_ICON.attempt;
  const position = t('bulk.position', { index: index + 1, total });
  const choose = useCallback(() => {
    if (!current && archive.current()) {
      onChoose(id);
    }
  }, [archive, current, id, onChoose]);

  // A busy button still needs its disabled state announced, but its poster can stay put.
  const attempt = useMemo(() => reviewStill({ id, durationMs, link, version }), [id, durationMs, link, version]);
  const poster = vertical ? styles.portrait : styles.square;
  const dimmed = reviewed && !current;
  const posterStyle = useMemo(() => [poster, dimmed && styles.reviewed], [poster, dimmed]);
  return (
    <PressableSurface
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[position, status, project].filter(Boolean).join(', ')}
      accessibilityState={{ selected: current, disabled }}
      disabled={disabled}
      onPress={choose}
      style={[styles.tile, vertical ? styles.railTile : styles.stripTile]}
    >
      <View style={[styles.ring, current && styles.current]}>
        {missing && !link ? (
          <View style={[poster, styles.missing]}>
            <Icon name="error" size={22} color={storyColors.error} maxFontSizeMultiplier={1} />
          </View>
        ) : (
          <AttemptStill archive={archive} attempt={attempt} style={posterStyle} compact />
        )}
        {outcome && !missing ? (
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
});

/** A bounded window of local posters. AttemptStill shares one serial decoder with the logbook. */
export const ReviewStrip = memo(function ReviewStrip({
  archive,
  readings,
  currentId,
  onChoose,
  disabled,
  compact,
  vertical = false,
}: Props) {
  const list = useRef<FlatList<ReadClip>>(null);
  const selected = readings.findIndex(({ clip }) => clip.id === currentId);
  const center = useCallback(() => {
    if (selected >= 0) {
      list.current?.scrollToIndex({ index: selected, animated: false, viewPosition: 0.5 });
    }
  }, [selected]);
  useEffect(center, [center]);
  const render = useCallback(
    ({ item: { clip, project, outcome, isReady }, index }: ListRenderItemInfo<ReadClip>) => (
      <ReviewTile
        archive={archive}
        id={clip.id}
        durationMs={clip.durationMs}
        missing={clip.missing}
        link={clip.link}
        version={clip.version}
        outcome={outcome}
        climbName={project?.climbName}
        reviewed={isReady}
        current={clip.id === currentId}
        index={index}
        disabled={disabled}
        vertical={vertical}
        onChoose={onChoose}
      />
    ),
    [archive, currentId, disabled, onChoose, vertical],
  );

  if (!archive.current()) {
    return null;
  }
  return (
    <ReviewCount.Provider value={readings.length}>
      <FlatList
        key={vertical ? 'rail' : 'strip'}
        horizontal={!vertical}
        ref={list}
        data={readings}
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
    </ReviewCount.Provider>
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
