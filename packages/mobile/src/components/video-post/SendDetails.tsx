import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { sizedWall, spokenSize, videoPlace } from '../../lib/climb-videos/video-place';
import { borderRadius, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { useClimbName } from '../attempts/use-climb-name';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar, type SheetTopBarLeading } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { DetailRow } from './DetailRow';
import { byBoard, byWatchers, foldSends, isOnItsWay } from './group-details';
import { isOnASend, useLogLine } from './log-on-post';
import { NewLogStatus, NewLogTries } from './NewLogForm';
import { PostBar } from './PostBar';
import { StillStack } from './StillStack';
import { useAudienceSaves } from './use-audience-saves';
import { useClimbCaption } from './use-climb-caption';
import { usePageTop } from './use-page-top';
import type { PlaceToPost } from './use-place-to-post';
import type { VideoPostTarget } from './video-post-target';

const SHEETS = { board: lazy(() => import('./BoardSheet')), watchers: lazy(() => import('./AudienceSheet')) };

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
  /** Right under the bar: what they did just now, with the way back. */
  above?: ReactNode;
  onPost: () => void;
};

type Open = { kind: 'watchers' | 'board'; ids: readonly string[] };

/** The last page before Post: what goes up, who can read each log, and the board each video names. */
export function SendDetails({ sends, leading, number, isLinked, isBusy, onEdited, above, onPost }: SendDetailsProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const paddingTop = usePageTop();
  const { data: opened, visible, open, close, clearIfClosed } = useDeferredSheetData<Open>();
  const saves = useAudienceSaves();
  const [isUnfolded, setUnfolded] = useState(false);
  const Sheet = opened && SHEETS[opened.kind];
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

  const placed = sends.flatMap(({ id, target, still, place }) =>
    place ? [{ id, name: target.climb.name, still, place }] : [],
  );
  const watchers = byWatchers(placed);
  const boards = byBoard(placed);
  const { shown, folded } = foldSends(sends, isUnfolded);
  const openSheet = (kind: Open['kind'], group: readonly { id: string }[]) => {
    saves.startOver();
    open({ kind, ids: group.map(({ id }) => id) });
  };
  // One that is no send yet has its own words. What is only a video is counted as one.
  const areSends = placed.every(({ place }) => isOnASend(place.log.on, place.newLog?.form.status));
  const counted = (count: number) => (areSends ? t('sendBatch.sends', { count }) : t('bulk.videos', { count }));
  const namesOf = (group: typeof placed) => group.map(({ name }) => nameOf(name)).join(', ');
  // With more than one row, a picture and the names say which sends a row is about.
  const hasStacks = watchers.length > 1 || boards.length > 1;
  const rowAbout = (group: typeof placed, rows: number, icon: IconName, words: readonly string[]) => ({
    leading:
      rows > 1 ? (
        <StillStack sends={group} />
      ) : (
        <View style={hasStacks ? insetGroupedRowStyles.leading : styles.icon}>
          <Icon name={icon} size={22} color={storyColors.label} />
        </View>
      ),
    about: rows > 1 ? namesOf(group) : null,
    label: [
      ...words,
      ...(sends.length > 1 ? [t('place.about', { sends: counted(group.length), names: namesOf(group) })] : []),
    ].join(', '),
  });
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar title={counted(sends.length)} leading={{ ...leading, disabled: isBusy }} />
      {above}
      <ScrollView contentContainerStyle={styles.content} alwaysBounceVertical={false}>
        <ReadableColumn style={styles.column} pointerEvents={isBusy ? 'none' : 'auto'}>
          <InsetGroupedList>
            {shown.flatMap((send) => [
              <SendRow key={send.id} send={send} />,
              ...newLogRows(send, () => onEdited?.([send.id])),
            ])}
            {folded.length > 0 ? (
              <PressableSurface
                onPress={() => setUnfolded(true)}
                feedback="opacity"
                accessibilityRole="button"
                accessibilityLabel={t('place.showAll', { sends: counted(sends.length) })}
                style={insetGroupedRowStyles.row}
                testID="details-more"
              >
                <StillStack sends={folded} hasCount={false} />
                <Text variant="body" color={storyColors.label} style={styles.more}>
                  {`+${folded.length}`}
                </Text>
                <Icon name="chevron.down" size={16} color={storyColors.tertiaryLabel} />
              </PressableSurface>
            ) : null}
          </InsetGroupedList>
          {placed.length > 0 ? (
            <InsetGroupedList separatorInset={hasStacks ? 'regular' : 'compact'}>
              {watchers.map((group) => {
                const answer = group[0].place.watchers;
                return (
                  <DetailRow
                    key={`watchers-${group[0].id}`}
                    answer={answer}
                    {...rowAbout(group, watchers.length, 'visibility', [answer])}
                    onPress={group.some(({ place }) => place.picker) ? () => openSheet('watchers', group) : null}
                    testID="details-watchers"
                  />
                );
              })}
              {boards.map((group) => {
                const { board, wallSize, boardName, layoutId, boards: choices } = group[0].place;
                const place = wallSize ? sizedWall(boardName, layoutId, wallSize) : videoPlace(board, boardName, t);
                const isOpen = board === null && choices?.chosenUuid === undefined;
                const answer = isOpen ? t('place.choose') : place;
                return (
                  <DetailRow
                    key={`board-${group[0].id}`}
                    answer={answer}
                    isMissing={isOpen}
                    note={
                      group.some(({ place: { board } }) => board?.seenBy === 'EVERYONE' || board?.seenBy === null)
                        ? t('place.publicBoard')
                        : undefined
                    }
                    {...rowAbout(group, boards.length, 'location', [t('place.board'), spokenSize(answer, t)])}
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
          note={
            <Text
              variant="footnote"
              color={storyColors.secondaryLabel}
              maxFontSizeMultiplier={2}
              style={styles.publicNotice}
            >
              {t('post.publicNotice')}
            </Text>
          }
          title={number > 1 ? t('yours.post', { number }) : t('post.post')}
          onPress={onPost}
          isLoading={isBusy || saves.isSaving || placed.some(({ place }) => isOnItsWay(place))}
          isDisabled={placed.some(({ place }) => !place.isReady)}
          testID="details-post"
        />
      ) : null}
      {opened && Sheet ? (
        <Suspense fallback={null}>
          <Sheet
            sends={placed.filter(({ id }) => opened.ids.includes(id))}
            visible={visible}
            opening={opened}
            saves={saves}
            onEdited={(ids) => onEdited?.(ids)}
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
  icon: { width: 36, alignItems: 'center' },
  more: { flex: 1 },
  note: { paddingHorizontal: spacing[4] },
  publicNotice: { flex: 1, textAlign: 'center', paddingBottom: spacing[2] },
});
