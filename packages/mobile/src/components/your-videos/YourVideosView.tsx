import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { LibraryExtent } from '../../lib/attempts/types';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { AppMenu } from '../AppMenu';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { insetGroupedPosition, InsetGroupedCell, type InsetGroupedCellPosition } from '../InsetGroupedCell';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import {
  EVERYTHING,
  filterChoices,
  filterLabel,
  isFiltered,
  isFilterShown,
  type LibraryFilter,
} from './library-filter';
import type { RowOfVideo } from './CloudVideoRow';
import { FiledForYouRow } from './FiledForYouRow';
import { PostedElsewhereRow, type PostedElsewhere } from './PostedElsewhereRow';
import { ToSortRow } from './ToSortRow';
import type { SortedVideo, VideoDay } from './your-video';
import { YourVideosBar, type YourVideosBarProps } from './YourVideosBar';
import { LibraryGround } from './YourVideosFrame';

type Line =
  | { kind: 'title'; key: string; title: string }
  | { kind: 'video'; key: string; video: SortedVideo; position: InsetGroupedCellPosition }
  | { kind: 'posted'; key: string; posted: PostedElsewhere; position: InsetGroupedCellPosition };

const keyOf = ({ key }: Line) => key;
const kindOf = ({ kind }: Line) => kind;

export type YourVideosViewProps = Pick<RowOfVideo, 'stillOf' | 'gradeOf' | 'onOpen' | 'onSelect'> &
  Omit<YourVideosBarProps, 'canSelect'> & {
    /** The page of one climb. */
    climb: { name: string; grade: ReactElement | null } | null;
    /** The page of one session, by its name or its day. Without a climb and a session it is every video there is. */
    session: string | null;
    /** Videos without a climb or a result yet. */
    toSort: number;
    onSort: () => void;
    /** What the last import filed by itself, while Undo still works. */
    filed?: number;
    onFiled?: () => void;
    /** How the ones they are posting are doing. It keeps itself up to date and draws nothing while there are none. */
    posting?: ReactElement;
    /** What there is to say about all of these videos that are only in iCloud. */
    cloudLine: ReactNode;
    /** Draws the row of a video. It keeps its identity, or every row draws again. */
    rowOf: (row: RowOfVideo) => ReactElement;
    days: readonly VideoDay[];
    /** Up on Boardsesh and not on this phone. Under everything that is. */
    postedElsewhere: readonly PostedElsewhere[];
    onOpenPosted: (posted: PostedElsewhere) => void;
    extent: LibraryExtent;
    filter: LibraryFilter;
    /** They came from one of their logs, so it can be only the videos of that one. */
    hasLog: boolean;
    /** The climb has videos, on whichever log. */
    isAnyOnClimb: boolean;
    onFilter: (filter: LibraryFilter) => void;
    /** What is selected, or null while nothing is being selected. */
    selected: ReadonlySet<string> | null;
    /** `loading`: there is more to come. `more`: there is, and it waits for them. */
    rest: 'loading' | 'more' | 'failed' | 'all';
    onEndReached: () => void;
    onShowMore: () => void;
    onRetry: () => void;
    onImport: () => void;
    /** What the button under an empty list says. */
    importLabel: string;
    /** What went wrong, what came of something, or how far it is. Between the bar and the list. */
    messages?: ReactNode;
    /** Under the list, for what comes and goes by itself: there it never moves a row from under a finger. */
    footer?: ReactNode;
  };

/** Every video a climber saved, by day. What to do with them is in the bar. */
export function YourVideosView(props: YourVideosViewProps) {
  const { climb, session, toSort, onSort, days, postedElsewhere, onOpenPosted, extent, filter, hasLog, onFilter } =
    props;
  const { isAnyOnClimb, cloudLine, rowOf, importLabel } = props;
  const { selected, rest, onEndReached, onShowMore, onRetry, onImport, messages, stillOf, gradeOf, onOpen, onSelect } =
    props;
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { systemColors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const hasClimb = climb === null;

  const lines = useMemo<Line[]>(() => {
    const ofDays = days.flatMap(({ key, title, videos }): Line[] => [
      { kind: 'title', key, title },
      ...videos.map((video, index): Line => {
        return { kind: 'video', key: video.id, video, position: insetGroupedPosition(index, videos.length) };
      }),
    ]);
    const elsewhere = postedElsewhere.map((posted, index): Line => {
      const position = insetGroupedPosition(index, postedElsewhere.length);
      return { kind: 'posted', key: `posted-${posted.video.id}`, posted, position };
    });
    const heading: Line[] =
      elsewhere.length > 0 ? [{ kind: 'title', key: 'posted-elsewhere', title: t('attempts.notHere') }] : [];
    return [...ofDays, ...heading, ...elsewhere];
  }, [t, days, postedElsewhere]);

  const renderLine = useCallback<ListRenderItem<Line>>(
    ({ item }) => {
      switch (item.kind) {
        case 'title':
          return <SectionHeader title={item.title} />;
        case 'video':
          return (
            <InsetGroupedCell position={item.position}>
              {rowOf({
                video: item.video,
                hasClimb,
                isSelected: selected?.has(item.key) ?? null,
                stillOf,
                gradeOf,
                onOpen,
                onSelect,
              })}
            </InsetGroupedCell>
          );
        case 'posted':
          return (
            <InsetGroupedCell position={item.position}>
              <PostedElsewhereRow posted={item.posted} onOpen={onOpenPosted} />
            </InsetGroupedCell>
          );
      }
    },
    [rowOf, hasClimb, selected, stillOf, gradeOf, onOpen, onSelect, onOpenPosted],
  );

  const choices = useMemo(
    () => (isFilterShown(extent, filter, hasLog) ? filterChoices(t, filter, extent.angles, hasLog) : []),
    [t, extent, filter, hasLog],
  );
  const isEmpty = lines.length === 0;
  const isAnyPosted = useMemo(
    () => postedElsewhere.length > 0 || days.some(({ videos }) => videos.some(({ state }) => state === 'posted')),
    [days, postedElsewhere],
  );
  const heading = climb?.name ?? session;
  const head = (
    <View style={styles.head}>
      {heading ? (
        <View style={styles.climb} accessible accessibilityRole="header">
          <Text variant="title2" emphasized style={styles.name}>
            {heading}
          </Text>
          {climb?.grade}
        </View>
      ) : null}
      {toSort > 0 ? <ToSortRow count={toSort} onOpen={selected || props.isBusy ? null : onSort} /> : null}
      {props.filed && props.onFiled ? (
        <FiledForYouRow count={props.filed} onOpen={selected || props.isBusy ? null : props.onFiled} />
      ) : null}
      {props.posting}
      {cloudLine}
      {choices.length > 0 ? (
        <View style={styles.filter}>
          <AppMenu
            label={filterLabel(t, filter)}
            textAppearance="plain"
            labelColor={isFiltered(filter) || filter.isThisLog ? systemColors.accent : systemColors.label}
            actions={choices}
            onSelectIndex={(index) => choices[index] && onFilter(choices[index].next)}
          />
        </View>
      ) : null}
    </View>
  );
  const foot = () => {
    if (rest === 'loading') {
      return <ActivityIndicator accessibilityLabel={common('actions.loading')} style={styles.foot} />;
    }
    if (rest === 'failed') {
      return (
        <View style={styles.foot}>
          <Button title={common('actions.retry')} variant="tonal" onPress={onRetry} />
        </View>
      );
    }
    if (isEmpty) {
      return null;
    }
    if (rest === 'more') {
      return (
        <View style={styles.foot}>
          <TextAction label={t('settings.showMore')} onPress={onShowMore} />
        </View>
      );
    }
    return (
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.foot}>
        {isAnyPosted ? t('attempts.private') : t('yours.private')}
      </Text>
    );
  };
  const emptyTitle = () => {
    if (filter.isThisLog) {
      return t('yours.emptyLog');
    }
    return session === null ? t('yours.empty') : t('yours.emptySession');
  };
  const empty = () => {
    if (rest === 'loading' || rest === 'failed') {
      return null;
    }
    if (isFiltered(filter)) {
      return (
        <EmptyState
          size="section"
          title={rest === 'more' ? t('yours.filterNoneYet') : t('yours.filterNone')}
          actions={
            <>
              <Button title={t('yours.filterReset')} variant="tonal" onPress={() => onFilter(EVERYTHING)} />
              {rest === 'more' ? (
                <View style={styles.underButton}>
                  <TextAction label={t('settings.showMore')} onPress={onShowMore} />
                </View>
              ) : null}
            </>
          }
        />
      );
    }
    return toSort > 0 ? null : (
      <EmptyState
        size="section"
        icon="video"
        title={emptyTitle()}
        body={t('yours.emptyBody')}
        actions={
          <>
            <Button title={importLabel} onPress={onImport} disabled={props.isBusy} />
            {filter.isThisLog && isAnyOnClimb ? (
              <View style={styles.underButton}>
                <TextAction label={t('yours.wholeClimb')} onPress={() => onFilter(EVERYTHING)} />
              </View>
            ) : null}
          </>
        }
      />
    );
  };
  return (
    <LibraryGround>
      <YourVideosBar
        selection={props.selection}
        add={props.add}
        canSelect={days.length > 0}
        isBusy={props.isBusy}
        onClose={props.onClose}
        onStartSelecting={props.onStartSelecting}
        onStopSelecting={props.onStopSelecting}
        onPost={props.onPost}
      />
      {messages}
      <FlashList
        data={lines}
        renderItem={renderLine}
        keyExtractor={keyOf}
        getItemType={kindOf}
        extraData={renderLine}
        contentContainerStyle={{ paddingBottom: bottom + spacing[6] }}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        ListHeaderComponent={head}
        ListEmptyComponent={empty()}
        ListFooterComponent={foot()}
      />
      {props.footer}
    </LibraryGround>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: spacing[3], gap: spacing[3] },
  climb: {
    flexDirection: 'row',
    alignItems: 'baseline',
    columnGap: spacing[2],
    paddingHorizontal: spacing[4],
  },
  name: { flexShrink: 1 },
  filter: { flexDirection: 'row', paddingHorizontal: spacing[4] },
  /** Clear of the button above it, whose target it would reach into. */
  underButton: { paddingTop: spacing[4] },
  foot: { alignItems: 'center', paddingHorizontal: spacing[4], paddingTop: spacing[4], textAlign: 'center' },
});
