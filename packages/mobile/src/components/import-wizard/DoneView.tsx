import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { filedRows, type DoneRow } from '../../lib/attempts/import-wizard/done-rows';
import type { FiledItem } from '../../lib/attempts/import-wizard/filed-videos';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { InsetGroupedList } from '../InsetGroupedList';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { SheetTopBar } from '../SheetTopBar';
import { AttemptStill } from '../attempts/AttemptStill';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { FiledClimbRow, FiledVideoRow, type RenderGrade } from './FiledRow';
import { InlineUndo } from './InlineUndo';
import type { LastAnswerLine } from './use-last-answer';

/** So many stills say "these sends" without a row of tiny ones. */
const MOST_COVERS = 5;
const keyOf = ({ type, key }: DoneRow) => `${type}:${key}`;
const typeOf = ({ type }: DoneRow) => type;

type Props = {
  archive: Archive;
  saved: number;
  filed: readonly FiledItem[];
  pictures: ReadonlyMap<string, Attempt>;
  covers: readonly Attempt[];
  toPost: number;
  toLog: number;
  /** Sends to look through for Instagram. */
  toShare: number;
  leftToCheck: number;
  /** Of earlier imports, and settled by the logbook. */
  readyCount: number;
  takingSpace: number;
  /** Were picked and never came in. */
  missed: number;
  /** Null when only picking them again helps. */
  onRetry: (() => void) | null;
  /** What came of the last tap. A toast would be behind this cover. */
  notice: string | null;
  /** The answer that led here. */
  last: LastAnswerLine | null;
  isUndoing: boolean;
  renderGrade: RenderGrade;
  /** Each stable. */
  onUndo: (id: string) => void;
  onUndoTrim: (id: string) => void;
  onUndoAll: () => void;
  onPost: () => void;
  onLog: () => void;
  onShare: () => void;
  onCheck: () => void;
  onSaveReady: () => void;
  onSeeAll: () => void;
  onClose: () => void;
};

function NextRow({ icon, title, note, onPress, testID }: RowProps) {
  return (
    <ArtRow
      art={<Icon name={icon} size={22} color={colors.accent} />}
      artSize="regular"
      title={title}
      titleVariant="body"
      subtitle={note}
      accessory="chevron"
      onPress={onPress}
      testID={testID}
    />
  );
}
type RowProps = { icon: IconName; title: string; note?: string; onPress: () => void; testID: string };

function PostCard({ archive, covers, toPost, onPost }: Pick<Props, 'archive' | 'covers' | 'toPost' | 'onPost'>) {
  const { t } = useTranslation('video');
  const title = t('wizard.done.post', { count: toPost });
  const note = t('wizard.done.postNote');
  return (
    <PressableSurface
      onPress={onPost}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${note}`}
      style={styles.post}
      testID="done-post"
    >
      <View style={styles.covers}>
        {covers.slice(0, MOST_COVERS).map((clip) => (
          <AttemptStill key={clip.id} archive={archive} attempt={clip} style={styles.cover} />
        ))}
      </View>
      <View style={styles.postWords}>
        <View style={styles.words}>
          <Text variant="title3" emphasized color={colors.label}>
            {title}
          </Text>
          <Text variant="subheadline" color={colors.secondaryLabel}>
            {note}
          </Text>
        </View>
        <NavigationChevron weight="semibold" color={colors.secondaryLabel} />
      </View>
    </PressableSurface>
  );
}

/** What came of an import, and what there is to do with it next. Nothing here happens by itself. */
export function DoneView(props: Props) {
  const { archive, saved, filed, pictures, toPost, toLog, toShare, leftToCheck, readyCount, missed } = props;
  const { takingSpace, notice, last, isUndoing, renderGrade, onUndo, onUndoTrim, onUndoAll } = props;
  const { onLog, onShare, onCheck, onSaveReady, onSeeAll, onRetry, onClose } = props;
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const rows = useMemo(() => filedRows(filed), [filed]);
  const renderItem = useCallback(
    ({ item }: { item: DoneRow }) =>
      item.type === 'climb' ? (
        <FiledClimbRow row={item} renderGrade={renderGrade} />
      ) : (
        <FiledVideoRow
          archive={archive}
          row={item}
          clip={pictures.get(item.key)}
          onUndo={onUndo}
          onUndoTrim={onUndoTrim}
        />
      ),
    [archive, pictures, renderGrade, onUndo, onUndoTrim],
  );
  return (
    <>
      <SheetTopBar
        title={t('attempts.import')}
        trailing={{
          label: common('actions.done'),
          kind: 'confirm',
          prominent: true,
          onPress: onClose,
          testID: 'import-done',
        }}
      />
      <FlashList
        data={rows}
        renderItem={renderItem}
        keyExtractor={keyOf}
        getItemType={typeOf}
        extraData={pictures}
        contentContainerStyle={{ paddingBottom: bottom + spacing[6] }}
        testID="import-done-list"
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.message}>
              <Text
                variant="title1"
                emphasized
                accessibilityRole="header"
                color={colors.label}
                style={styles.centred}
                testID="done-saved"
              >
                {saved ? t('wizard.done.saved', { count: saved }) : t('wizard.done.none')}
              </Text>
              {saved ? (
                <Text variant="subheadline" color={colors.secondaryLabel} style={styles.centred}>
                  {t('wizard.done.private')}
                </Text>
              ) : null}
            </View>
            {last ? (
              <InlineUndo
                line={last.line}
                action={t('bulk.undo')}
                accessibilityLabel={t('check.last.undo')}
                onPress={last.onUndo}
                isCentred
                testID="done-last"
              />
            ) : null}
            {notice ? (
              <Text variant="subheadline" color={colors.label} style={styles.centred} testID="done-notice">
                {notice}
              </Text>
            ) : null}
            {toPost ? <PostCard {...props} /> : null}
            <InsetGroupedList testID="done-next">
              {toLog ? (
                <NextRow
                  icon="tick"
                  title={t('wizard.done.log', { count: toLog })}
                  note={t('wizard.done.logNote', { count: toLog })}
                  onPress={onLog}
                  testID="done-log"
                />
              ) : null}
              {leftToCheck ? (
                <NextRow
                  icon="queue"
                  title={t('wizard.done.more', { count: leftToCheck })}
                  onPress={onCheck}
                  testID="done-check"
                />
              ) : null}
              {missed && onRetry ? (
                <NextRow
                  icon="refresh"
                  title={t('bulk.arriving.missed', { count: missed })}
                  note={t('wizard.pick.again')}
                  onPress={onRetry}
                  testID="done-retry"
                />
              ) : null}
              {readyCount ? (
                <NextRow
                  icon="tick"
                  title={t('wizard.done.saveReady', { count: readyCount })}
                  onPress={onSaveReady}
                  testID="done-save-ready"
                />
              ) : null}
              {toShare ? (
                <NextRow
                  icon="instagram"
                  title={t('wizard.done.instagram', { count: toShare })}
                  onPress={onShare}
                  testID="done-instagram"
                />
              ) : null}
              <NextRow icon="video" title={t('wizard.done.see')} onPress={onSeeAll} testID="done-see" />
            </InsetGroupedList>
            {missed && !onRetry ? (
              <Text variant="subheadline" color={colors.label} style={styles.centred} testID="done-missed">
                {t('bulk.arriving.lost', { count: missed })}
              </Text>
            ) : null}
            {takingSpace ? (
              <Text variant="footnote" color={colors.secondaryLabel} style={styles.centred}>
                {t('wizard.done.space', { count: takingSpace })}
              </Text>
            ) : null}
            {filed.length ? (
              <View style={styles.filed}>
                <Text variant="title3" emphasized accessibilityRole="header" color={colors.label} style={styles.words}>
                  {t('wizard.done.filed', { count: filed.length })}
                </Text>
                {isUndoing ? null : (
                  <TextAction label={t('wizard.done.undoAll')} onPress={onUndoAll} testID="undo-all" />
                )}
              </View>
            ) : null}
          </View>
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[5], paddingHorizontal: spacing[4], paddingTop: spacing[4] },
  message: { alignItems: 'center', gap: spacing[1] },
  centred: { textAlign: 'center' },
  post: {
    gap: spacing[3],
    padding: spacing[4],
    backgroundColor: colors.card,
    borderColor: colors.fill,
    borderWidth: 2,
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  covers: { flexDirection: 'row', gap: spacing[2] },
  // One send keeps the shape of a video and doesn't fill the card.
  cover: { flex: 1, maxWidth: 96, width: undefined, height: undefined, aspectRatio: 3 / 4 },
  postWords: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1 },
  filed: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingTop: spacing[2] },
});
