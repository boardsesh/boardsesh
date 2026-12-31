import { lazy, Suspense, useCallback, useEffect, type ReactNode } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { sizedWall, videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import { borderRadius, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { useClimbName } from '../attempts/use-climb-name';
import { Icon } from '../Icon';
import { InsetGroupedList } from '../InsetGroupedList';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar, type SheetTopBarLeading } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { DetailRow } from './DetailRow';
import { byBoard, byWatchers, withPick, type BoardPicks } from './group-details';
import { isOnASend, useLogLine } from './log-on-post';
import { NewLogStatus, NewLogTries } from './NewLogForm';
import { PostBar } from './PostBar';
import { useClimbCaption } from './use-climb-caption';
import { usePageTop } from './use-page-top';
import type { PlaceToPost } from './use-place-to-post';
import type { VideoPostTarget } from './video-post-target';

const DetailsSheet = lazy(() => import('./DetailsSheet'));

/** The part of a place that this page shows and changes. */
export type PlaceOnDetails = Pick<
  PlaceToPost,
  | 'log'
  | 'newLog'
  | 'problem'
  | 'isReady'
  | 'watchers'
  | 'picker'
  | 'board'
  | 'wallSize'
  | 'boardName'
  | 'layoutId'
  | 'boards'
>;

export type SendDetail = {
  id: string;
  target: Pick<VideoPostTarget, 'climb' | 'difficulty' | 'layoutId'>;
  still: ReactNode;
  /** Null while it can't go up the way it is, and until that is known. */
  place: PlaceOnDetails | null;
  /** Why it can't, or that they never said yes to it. Goes before what is wrong with its log. */
  problem: string | null;
  /** To the page of the video. */
  onPress: (() => void) | null;
};

type SendDetailsProps = {
  sends: readonly SendDetail[];
  leading: Pick<SheetTopBarLeading, 'kind' | 'onPress'>;
  /** What Post is about. */
  number: number;
  /** At least one of them stays in their photos, where they can change it later. */
  isLinked: boolean;
  /** The question about all of them is up, or they are on their way. */
  isBusy: boolean;
  /** They chose something here that is not written down until Post. */
  onEdited?: (ids: readonly string[]) => void;
  /** Which sends got their board with the same answer. Kept for as long as the page can come back. */
  boardPicks?: BoardPicks;
  onBoardPicks?: (picks: BoardPicks) => void;
  /** Right under the bar: what they did just now, with the way back. */
  above?: ReactNode;
  onPost: () => void;
};

/** For their eyes: what others see when the name of the board isn't for everyone. */
const whoSees = (board: ClimbVideoBoard, boardName: string, t: TFunction<'video'>) =>
  board.seenBy === 'EVERYONE' ? null : (whatOthersSee(board, boardName, t) ?? t('place.unsure'));

const NO_PICKS: BoardPicks = new Map();

type Open = { kind: 'watchers' | 'board'; ids: readonly string[] };

/** The last page before Post: what goes up, who can watch it, and the board that it names. */
export function SendDetails({
  sends,
  leading,
  number,
  isLinked,
  isBusy,
  onEdited,
  boardPicks = NO_PICKS,
  onBoardPicks,
  above,
  onPost,
}: SendDetailsProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const paddingTop = usePageTop();
  const { data: opened, visible, open, close, clearIfClosed } = useDeferredSheetData<Open>();
  const isFocused = useIsFocused();
  const { onPress: leave } = leading;
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isBusy) {
        leave();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, isBusy, leave]);

  const placed = sends.flatMap(({ id, target, place }) => (place ? [{ id, name: target.climb.name, place }] : []));
  const watchers = byWatchers(placed);
  const boards = byBoard(placed, boardPicks);
  const openSheet = useCallback(
    (kind: Open['kind'], group: readonly { id: string }[]) => open({ kind, ids: group.map(({ id }) => id) }),
    [open],
  );
  // One that is no send yet has its own words. What is only a video is counted as one.
  const areSends = placed.every(({ place }) => isOnASend(place.log.on, place.newLog?.form.status));
  const counted = (count: number) => (areSends ? t('sendBatch.sends', { count }) : t('bulk.videos', { count }));
  /** Which sends a row is about, and how many. Nothing for a row about all of them. */
  const about = (group: typeof placed, groups: number) =>
    groups > 1
      ? [group.length > 1 && counted(group.length), group.map(({ name }) => nameOf(name)).join(', ')]
          .filter(Boolean)
          .join(' · ')
      : '';
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar title={counted(sends.length)} leading={{ ...leading, disabled: isBusy }} />
      {above}
      <ScrollView contentContainerStyle={styles.content} alwaysBounceVertical={false}>
        <ReadableColumn style={styles.column} pointerEvents={isBusy ? 'none' : 'auto'}>
          <InsetGroupedList>
            {sends.flatMap((send) => [
              <SendRow key={send.id} send={send} />,
              ...newLogRows(send, () => onEdited?.([send.id])),
            ])}
          </InsetGroupedList>
          {placed.length > 0 ? (
            <InsetGroupedList separatorInset="compact">
              {watchers.map((group) => (
                <DetailRow
                  key={`watchers-${group[0].id}`}
                  icon="visibility"
                  title={group[0].place.watchers}
                  about={about(group, watchers.length)}
                  onPress={group.some(({ place }) => place.picker) ? () => openSheet('watchers', group) : null}
                  testID="details-watchers"
                />
              ))}
              {boards.map((group) => {
                const { board, wallSize, boardName, layoutId, boards: choices } = group[0].place;
                const place = wallSize ? sizedWall(boardName, layoutId, wallSize) : videoPlace(board, boardName, t);
                const isOpen = board === null && choices?.chosenUuid === undefined;
                return (
                  <DetailRow
                    key={`board-${group[0].id}`}
                    icon="location"
                    title={t('place.board')}
                    about={[about(group, boards.length), board && whoSees(board, boardName, t)]
                      .filter(Boolean)
                      .join('\n')}
                    value={isOpen ? t('place.choose') : place}
                    isMissing={isOpen}
                    onPress={() => openSheet('board', group)}
                    testID="details-board"
                  />
                );
              })}
            </InsetGroupedList>
          ) : null}
          {isLinked ? (
            <Text variant="footnote" color={storyColors.secondaryLabel} style={styles.note}>
              {t('post.copyNote')}
            </Text>
          ) : null}
        </ReadableColumn>
      </ScrollView>
      {number > 0 ? (
        <PostBar
          page="details"
          title={number > 1 ? t('yours.post', { number }) : t('post.post')}
          onPress={onPost}
          isLoading={isBusy}
          isDisabled={placed.some(({ place }) => !place.isReady)}
          testID="details-post"
        />
      ) : null}
      {opened ? (
        <Suspense fallback={null}>
          <DetailsSheet
            kind={opened.kind}
            sends={placed.filter(({ id }) => opened.ids.includes(id))}
            visible={visible}
            onEdited={() => {
              onBoardPicks?.(withPick(boardPicks, opened.ids));
              onEdited?.(opened.ids);
            }}
            onClose={close}
            onFullyDismissed={clearIfClosed}
          />
        </Suspense>
      ) : null}
    </View>
  );
}

/** How it went, for a log that Post makes. */
function newLogRows({ id, place }: SendDetail, onEdited: () => void) {
  if (!place?.newLog) {
    return [];
  }
  const { form, onChange } = place.newLog;
  const change: typeof onChange = (next) => {
    onEdited();
    onChange(next);
  };
  return [
    <NewLogStatus key={`${id}-status`} form={form} onChange={change} />,
    ...(form.status === 'flash' ? [] : [<NewLogTries key={`${id}-tries`} form={form} onChange={change} />]),
  ];
}

function SendRow({ send: { id, target, still, place, problem, onPress } }: { send: SendDetail }) {
  const { titled } = useClimbCaption(target);
  const line = useLogLine(place?.log.on ?? null);
  const wrong = problem ?? place?.problem ?? null;
  return (
    <ArtRow
      art={<View style={styles.still}>{still}</View>}
      artSize="regular"
      title={titled}
      titleVariant="body"
      subtitle={
        wrong === null ? (
          line
        ) : (
          <View style={styles.wrong}>
            <Icon name="warning" size={14} color={storyColors.secondaryLabel} />
            <Text variant="subheadline" color={storyColors.secondaryLabel} style={styles.words}>
              {wrong}
            </Text>
          </View>
        )
      }
      accessory={onPress ? 'chevron' : undefined}
      onPress={onPress ?? undefined}
      testID={`details-send-${id}`}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[4] },
  column: { gap: spacing[4] },
  still: { width: 44, height: 56, borderRadius: borderRadius.md, overflow: 'hidden' },
  wrong: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  words: { flexShrink: 1 },
  note: { paddingHorizontal: spacing[4] },
});
