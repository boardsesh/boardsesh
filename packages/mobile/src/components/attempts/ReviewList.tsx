import { useCallback, useMemo, useRef, useState, type ComponentType, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FlatList,
  StyleSheet,
  View,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReadClip, ReviewGroup } from '../../lib/attempts/review-groups';
import type { Archive } from '../../lib/attempts/use-archive';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import type { ClimbHeadingProps } from './ClimbHeading';
import { ReviewGroupHeader } from './ReviewGroupHeader';
import { ReviewRow } from './ReviewRow';
import { useReviewText } from './review-text';

type Props = {
  archive: Archive;
  groups: readonly ReviewGroup[];
  /** The logbook is still being read. */
  loading: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onFlip: (reading: ReadClip) => void;
  onChange: (ids: readonly string[]) => void;
  Heading?: ComponentType<ClimbHeadingProps>;
  /** Kept outside, so the list is where it was after watching a video. */
  scrolled?: RefObject<ListPlace>;
};
export type ListPlace = { offset: number; rows: number };
type Item =
  | { type: 'day'; key: string; day: string }
  | { type: 'group'; key: string; group: ReviewGroup }
  | { type: 'video'; key: string; reading: ReadClip; isLast: boolean };
const keyOf = ({ key }: Item) => key;

function Intro({ matched, total, loading }: { matched: number; total: number; loading: boolean }) {
  const { t } = useTranslation('video');
  // After a save the ones that matched are gone, and "0 of 8" would read as a failure.
  const found = matched ? t('bulk.matched', { number: matched, total }) : t('bulk.videos', { count: total });
  return (
    <View style={styles.intro}>
      <Text variant="headline" color={colors.label} accessibilityLiveRegion="polite">
        {loading ? t('bulk.matching') : found}
      </Text>
      <View style={styles.private}>
        <Icon name="lock" color={colors.secondaryLabel} size={14} />
        <Text variant="footnote" color={colors.secondaryLabel} style={styles.words}>
          {t('bulk.private')}
        </Text>
      </View>
    </View>
  );
}

/** Every video on one screen, piled per climb, so a whole session can be checked at a glance. */
export function ReviewList({ archive, groups, loading, busy, onOpen, onFlip, onChange, Heading, scrolled }: Props) {
  const { day, isToday } = useReviewText();
  const { bottom } = useSafeAreaInsets();
  const inset = useMemo(() => ({ paddingHorizontal: spacing[4], paddingBottom: bottom + spacing[4] }), [bottom]);
  const { items, total, matched } = useMemo(() => {
    const rows: Item[] = [];
    const times = groups.map(({ clips }) => clips[0].clip.filmedMs);
    // Today's session needs no date. Anything older does, or a climb is hard to remember.
    const isDated = times.some((at) => at !== null && !isToday(at));
    let shown: string | null | undefined;
    for (const group of groups) {
      if (isDated && group.day !== shown) {
        rows.push({ type: 'day', key: 'day ' + group.day, day: day(group.clips[0].clip.filmedMs) });
        shown = group.day;
      }
      rows.push({ type: 'group', key: 'group ' + group.key, group });
      group.clips.forEach((reading, index) =>
        rows.push({ type: 'video', key: reading.clip.id, reading, isLast: index === group.clips.length - 1 }),
      );
    }
    const readings = groups.flatMap(({ clips }) => clips);
    return { items: rows, total: readings.length, matched: readings.filter(({ project }) => project?.tickUuid).length };
  }, [day, groups, isToday]);
  const [start] = useState(() => scrolled?.current ?? { offset: 0, rows: 0 });
  const lastRow = useRef(start.rows);
  const onViewable = useCallback(({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    lastRow.current = viewableItems.at(-1)?.index ?? lastRow.current;
  }, []);
  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (scrolled) {
      scrolled.current = { offset: nativeEvent.contentOffset.y, rows: lastRow.current };
    }
  };

  const render = useCallback(
    ({ item }: ListRenderItemInfo<Item>) => {
      if (item.type === 'day') {
        return (
          <Text variant="title3" emphasized accessibilityRole="header" color={colors.label} style={styles.day}>
            {item.day}
          </Text>
        );
      }
      if (item.type === 'group') {
        return <ReviewGroupHeader group={item.group} disabled={busy} onChange={onChange} Heading={Heading} />;
      }
      return (
        <ReviewRow
          archive={archive}
          reading={item.reading}
          isLast={item.isLast}
          disabled={busy}
          onOpen={onOpen}
          onFlip={onFlip}
        />
      );
    },
    [Heading, archive, busy, onChange, onFlip, onOpen],
  );
  return (
    <FlatList
      data={items}
      renderItem={render}
      keyExtractor={keyOf}
      contentContainerStyle={inset}
      // Everything down to where the list was has to be there before it can go back to it.
      initialNumToRender={Math.max(14, start.rows + 4)}
      contentOffset={{ x: 0, y: start.offset }}
      onScroll={onScroll}
      scrollEventThrottle={100}
      onViewableItemsChanged={onViewable}
      maxToRenderPerBatch={8}
      windowSize={5}
      ListHeaderComponent={<Intro matched={matched} total={total} loading={loading} />}
      testID="review-list"
    />
  );
}

const styles = StyleSheet.create({
  intro: { gap: spacing[1], paddingTop: spacing[2], paddingHorizontal: spacing[1] },
  private: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  words: { flexShrink: 1 },
  day: { marginTop: spacing[6], paddingHorizontal: spacing[1] },
});
