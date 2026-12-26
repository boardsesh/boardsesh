import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { CapsuleRow } from '../filter-capsules/CapsuleRow';
import type { Capsule } from '../filter-capsules/CapsuleRow.types';
import { InsetGroupedCell, type InsetGroupedCellPosition } from '../InsetGroupedCell';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { usePageTop } from '../video-post/use-page-top';
import { ClimbGrade } from './ClimbGrade';
import { SortRow, type SortRowProps } from './SortRow';
import { VideoRow, type VideoRowProps } from './VideoRow';
import {
  isAnswered,
  selectedVideos,
  VIDEO_FILTERS,
  type SortedVideo,
  type VideoClimb,
  type VideoDay,
  type VideoFilter,
  type VideoToSort,
} from './your-video';
import { YourVideosBar } from './YourVideosBar';

type Line =
  | { kind: 'title'; key: string; title: string }
  | { kind: 'sort'; key: string; video: VideoToSort; position: InsetGroupedCellPosition }
  | { kind: 'filters'; key: string }
  | { kind: 'video'; key: string; video: SortedVideo; position: InsetGroupedCellPosition };

const positionOf = (index: number, count: number): InsetGroupedCellPosition => {
  if (count === 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
};
const keyOf = ({ key }: Line) => key;
const kindOf = ({ kind }: Line) => kind;

export type YourVideosViewProps = Pick<
  SortRowProps,
  'answers' | 'onOpen' | 'onPickClimb' | 'onConfirmClimb' | 'onAnswer'
> &
  Pick<VideoRowProps, 'menuOf' | 'onSelect' | 'onLog'> & {
    /** The page of one climb. Null for every video there is. */
    climb: VideoClimb | null;
    toSort: readonly VideoToSort[];
    days: readonly VideoDay[];
    filter: VideoFilter;
    onFilter: (filter: VideoFilter) => void;
    /** Videos that still come in, or that have to be found on this phone. Above everything, and scrolls along. */
    notices?: ReactNode;
    /** Null while nothing is being selected. */
    selected: readonly string[] | null;
    /** What ⋯ has for all of the selected ones. */
    selectionMenu: CompareMenuAction[];
    /** The picture of a video. It fills what it is put in. */
    stillOf: (id: string) => ReactElement;
    onFilm: () => void;
    onImport: () => void;
    onClose: () => void;
    onStartSelecting: () => void;
    onStopSelecting: () => void;
    onUndo: () => void;
    onSave: () => void;
    onPost: () => void;
  };

/** Your videos: what still needs an answer on top, and everything else by day under it. */
export function YourVideosView(props: YourVideosViewProps) {
  const { climb, toSort, days, filter, onFilter, notices, selected, selectionMenu, stillOf, answers, menuOf } = props;
  const { onOpen, onPickClimb, onConfirmClimb, onAnswer, onSelect, onLog, onFilm, onImport } = props;
  const { t } = useTranslation('video');
  const { surfaces, systemColors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const isSelecting = selected !== null;
  const hasClimb = climb === null;
  const isEmpty = toSort.length === 0 && days.length === 0;

  const lines = useMemo<Line[]>(() => {
    const sorting: Line[] =
      isSelecting || toSort.length === 0
        ? []
        : [
            { kind: 'title', key: 'to-sort', title: t('yours.toSort', { number: toSort.length }) },
            ...toSort.map((video, index): Line => {
              return { kind: 'sort', key: video.id, video, position: positionOf(index, toSort.length) };
            }),
          ];
    const filters: Line[] = hasClimb && !isSelecting ? [{ kind: 'filters', key: 'filters' }] : [];
    const sorted = days.flatMap(({ key, title, videos }): Line[] => [
      { kind: 'title', key, title },
      ...videos.map((video, index): Line => {
        return { kind: 'video', key: video.id, video, position: positionOf(index, videos.length) };
      }),
    ]);
    return isEmpty ? [] : [...sorting, ...filters, ...sorted];
  }, [t, toSort, days, hasClimb, isSelecting, isEmpty]);

  const capsules = useMemo<Capsule[]>(() => {
    const names = {
      all: t('yours.all'),
      sends: t('yours.sends'),
      attempts: t('yours.attempts'),
      posted: t('attempts.shared'),
    };
    return VIDEO_FILTERS.map((key) => {
      return { kind: 'toggle', key, label: names[key], active: filter === key, onPress: () => onFilter(key) };
    });
  }, [t, filter, onFilter]);

  const renderLine = useCallback<ListRenderItem<Line>>(
    ({ item }) => {
      switch (item.kind) {
        case 'title':
          return <SectionHeader title={item.title} />;
        case 'filters':
          return (
            <View style={styles.filters}>
              <CapsuleRow capsules={capsules} />
            </View>
          );
        case 'sort':
          return (
            <InsetGroupedCell position={item.position} separatorInset={answers === 'round' ? 'regular' : 'large'}>
              <SortRow
                video={item.video}
                answers={answers}
                still={stillOf(item.key)}
                onOpen={onOpen}
                onPickClimb={onPickClimb}
                onConfirmClimb={onConfirmClimb}
                onAnswer={onAnswer}
              />
            </InsetGroupedCell>
          );
        case 'video':
          return (
            <InsetGroupedCell position={item.position}>
              <VideoRow
                video={item.video}
                hasClimb={hasClimb}
                still={stillOf(item.key)}
                isSelected={selected === null ? null : selected.includes(item.key)}
                menuOf={menuOf}
                onOpen={onOpen}
                onSelect={onSelect}
                onLog={onLog}
              />
            </InsetGroupedCell>
          );
      }
    },
    [
      capsules,
      answers,
      stillOf,
      hasClimb,
      selected,
      menuOf,
      onOpen,
      onPickClimb,
      onConfirmClimb,
      onAnswer,
      onSelect,
      onLog,
    ],
  );

  const chosen = selected === null ? null : selectedVideos(days, selected);
  const whyNot =
    chosen &&
    [
      chosen.attempts > 0 && t('yours.staysPrivate', { count: chosen.attempts }),
      chosen.posted > 0 && t('yours.isPosted', { count: chosen.posted }),
    ]
      .filter(Boolean)
      .join(' · ');
  const add = [
    { label: t('attempts.import'), systemIcon: 'photo.on.rectangle', onSelect: onImport },
    { label: t('yours.film'), systemIcon: 'video', onSelect: onFilm },
  ];
  return (
    <View style={[styles.page, { paddingTop, backgroundColor: surfaces.grouped.page }]}>
      <YourVideosBar
        answered={toSort.filter(isAnswered).length}
        selection={chosen && { ...chosen, menu: selectionMenu }}
        add={add}
        hasVideos={days.length > 0}
        onClose={props.onClose}
        onSelect={props.onStartSelecting}
        onStopSelecting={props.onStopSelecting}
        onUndo={props.onUndo}
        onSave={props.onSave}
        onPost={props.onPost}
      />
      {whyNot ? (
        <Text
          variant="footnote"
          color={systemColors.secondaryLabel}
          style={styles.why}
          accessibilityLiveRegion="polite"
        >
          {whyNot}
        </Text>
      ) : null}
      <FlashList
        data={lines}
        renderItem={renderLine}
        keyExtractor={keyOf}
        getItemType={kindOf}
        extraData={renderLine}
        contentContainerStyle={{ paddingBottom: bottom + spacing[6] }}
        ListHeaderComponent={
          isSelecting || isEmpty ? null : (
            <View style={styles.head}>
              {climb ? (
                <View style={styles.climb} accessible accessibilityRole="header">
                  <Text variant="title2" emphasized style={styles.name}>
                    {climb.name}
                  </Text>
                  <ClimbGrade climb={climb} variant="title2" />
                </View>
              ) : null}
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('attempts.private')}
              </Text>
              {notices}
            </View>
          )
        }
        ListEmptyComponent={
          <EmptyState
            size="section"
            icon="video"
            title={t('yours.empty')}
            body={t('yours.emptyBody')}
            actions={<Button title={t('attempts.import')} onPress={onImport} />}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  head: { paddingHorizontal: spacing[4], paddingTop: spacing[3], gap: spacing[3] },
  climb: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[2] },
  name: { flexShrink: 1 },
  filters: { paddingTop: spacing[5] },
  why: { paddingHorizontal: spacing[4], paddingVertical: spacing[2], textAlign: 'center' },
});
