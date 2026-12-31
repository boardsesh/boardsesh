import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tileColumns, type DoneTile as Tile } from '../../lib/attempts/import-wizard/done-rows';
import type { Archive } from '../../lib/attempts/use-archive';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { BottomActionBar } from '../BottomActionBar';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { InsetGroupedList } from '../InsetGroupedList';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { DoneMenu } from './DoneMenu';
import { DoneTile, type DoneTileProps } from './DoneTile';
import { InlineUndo } from './InlineUndo';
import type { LastAnswerLine } from './use-last-answer';

const GUTTER = spacing[4];
const GAP = spacing[2];
const keyOf = ({ clip }: Tile) => clip.id;

type Props = {
  archive: Archive;
  /** Null until that is known. */
  saved: number | null;
  /** None of them is posted or on its way. */
  isAllPrivate: boolean;
  /** All that is saved, in the order it was filmed. */
  tiles: readonly Tile[];
  toPost: number;
  /** Some climb has more sends than the one that is posted of it. */
  isOnePerClimb: boolean;
  toLog: number;
  /** Sends to look through for Instagram. */
  toShare: number;
  leftToCheck: number;
  /** Of earlier imports, and settled by the logbook. */
  readyCount: number;
  /** Were picked and never came in. */
  missed: number;
  /** Null when only picking them again helps. */
  onRetry: (() => void) | null;
  /** What went wrong, or what the check waits for. A toast would be behind this cover. */
  notice: string | null;
  /** The answer that led here. */
  last: LastAnswerLine | null;
  isUndoing: boolean;
  /** Stories have no catalogue for the grades. */
  VideoTile?: ComponentType<DoneTileProps>;
  /** The first three stable. */
  onOpen: (id: string) => void;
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

type RowProps = { icon: IconName; title: string; note?: string; onPress?: () => void; testID: string };
function NextRow({ icon, title, note, onPress, testID }: RowProps) {
  return (
    <ArtRow
      art={<Icon name={icon} size={22} color={colors.accent} />}
      artSize="regular"
      title={title}
      titleVariant="body"
      subtitle={note}
      accessory={onPress ? 'chevron' : undefined}
      onPress={onPress}
      testID={testID}
    />
  );
}

/** What is left to do with the import, over the grid so a long one doesn't hide it. Nothing here happens by itself. */
function NextRows(props: Props) {
  const { toLog, leftToCheck, readyCount, missed, onLog, onCheck, onSaveReady, onRetry } = props;
  const { t } = useTranslation('video');
  if (!toLog && !leftToCheck && !readyCount && !(missed && onRetry)) {
    return null;
  }
  return (
    <InsetGroupedList testID="done-next">
      {leftToCheck ? (
        <NextRow
          icon="queue"
          title={t('wizard.done.more', { count: leftToCheck })}
          onPress={onCheck}
          testID="done-check"
        />
      ) : null}
      {toLog ? (
        <NextRow icon="tick" title={t('wizard.done.log', { count: toLog })} onPress={onLog} testID="done-log" />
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
    </InsetGroupedList>
  );
}

function SmallLine({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <View style={styles.line}>
      <Icon name={icon} size={13} color={colors.secondaryLabel} />
      <Text variant="footnote" color={colors.secondaryLabel} style={styles.words}>
        {children}
      </Text>
    </View>
  );
}

/** What came of an import: every video that was saved, and what there is to do with them next. */
export function DoneView(props: Props) {
  const {
    archive,
    saved,
    isAllPrivate,
    tiles,
    toPost,
    isOnePerClimb,
    toShare,
    missed,
    onRetry,
    notice,
    last,
    isUndoing,
    VideoTile = DoneTile,
  } = props;
  const { onOpen, onUndo, onUndoTrim, onUndoAll, onPost, onShare, onSeeAll, onClose } = props;
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const columns = tileColumns(width - GUTTER * 2, GAP, fontScale);
  const renderItem = useCallback(
    ({ item }: { item: Tile }) => (
      <View style={styles.cell}>
        <VideoTile
          archive={archive}
          clip={item.clip}
          filed={item.filed}
          onOpen={onOpen}
          onUndo={onUndo}
          onUndoTrim={onUndoTrim}
        />
      </View>
    ),
    [VideoTile, archive, onOpen, onUndo, onUndoTrim],
  );
  const hasFiled = tiles.some(({ filed }) => filed !== null);
  const postActions = useMemo(
    () => [{ title: t('wizard.done.post', { count: toPost }), onPress: onPost, testID: 'done-post' }],
    [t, toPost, onPost],
  );
  const title = () => {
    if (saved === null) {
      return t('attempts.import');
    }
    return saved ? t('wizard.done.saved', { count: saved }) : t('wizard.done.none');
  };
  return (
    <>
      <SheetTopBar
        title={title()}
        trailing={{
          label: common('actions.done'),
          kind: 'confirm',
          prominent: true,
          onPress: onClose,
          testID: 'import-done',
        }}
        trailingAccessory={
          <DoneMenu
            toShare={toShare}
            onShare={onShare}
            onSeeAll={onSeeAll}
            onUndoAll={hasFiled && !isUndoing ? onUndoAll : null}
          />
        }
      />
      <View style={styles.fill} onLayout={measure}>
        {width > 0 ? (
          <FlashList
            // Another number of columns is another list.
            key={columns}
            data={tiles}
            numColumns={columns}
            renderItem={renderItem}
            keyExtractor={keyOf}
            contentContainerStyle={{
              paddingHorizontal: GUTTER - GAP / 2,
              paddingTop: spacing[2],
              paddingBottom: toPost ? spacing[4] : bottom + spacing[6],
            }}
            testID="import-done-list"
            ListHeaderComponent={
              <View style={styles.header}>
                {saved && isAllPrivate ? <SmallLine icon="lock">{t('wizard.done.private')}</SmallLine> : null}
                {notice ? <SmallLine icon="warning">{notice}</SmallLine> : null}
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
                <NextRows {...props} />
              </View>
            }
            ListFooterComponent={
              missed && !onRetry ? (
                <View style={styles.footer}>
                  <InsetGroupedList>
                    <NextRow icon="warning" title={t('bulk.arriving.lost', { count: missed })} testID="done-missed" />
                  </InsetGroupedList>
                </View>
              ) : null
            }
          />
        ) : null}
      </View>
      {toPost ? (
        <BottomActionBar
          placement="screen"
          actions={postActions}
          note={
            isOnePerClimb ? (
              <Text variant="footnote" color={colors.secondaryLabel} style={styles.note}>
                {t('wizard.done.postNote')}
              </Text>
            ) : null
          }
          testID="done-bar"
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The list pads by the gutter less half a gap, and each cell adds that half on both of its sides.
  cell: { flex: 1, paddingHorizontal: GAP / 2, paddingBottom: spacing[2] },
  header: { paddingHorizontal: GAP / 2, paddingBottom: spacing[3], gap: spacing[2] },
  footer: { paddingHorizontal: GAP / 2, paddingTop: spacing[2] },
  line: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing[1] },
  words: { flexShrink: 1 },
  note: { flex: 1, textAlign: 'center', paddingBottom: spacing[2] },
});
