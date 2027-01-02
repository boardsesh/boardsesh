import { memo, useCallback, useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, View, useWindowDimensions, type FlatListProps } from 'react-native';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useWindowBottomInset } from '../../../hooks/use-window-bottom-inset';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { topBarFor } from '../../../theme/top-bar';
import { ChromeIconButton } from '../../ChromeIconButton';
import { InlineSheetError } from '../../InlineSheetError';
import { ModalSheet } from '../../ModalSheet';
import { SHEET_TOP_BAR_HEIGHT } from '../../SheetTopBarLayout';
import { BottomSheetFlatList } from '../../sheet-presentation';
import { LARGE_SNAP_POINTS } from '../../sheet-snap-points';
import { SheetTopBar } from '../../SheetTopBar';
import { Text } from '../../Text';
import { TextAction } from '../../TextAction';
import type { SwitcherBoards } from './home-switcher-boards';
import { homeSwitcherItems, type SwitcherItem } from './home-switcher-items';
import { SwitcherBoardRow, SWITCHER_ROW_ART_SIZE } from './SwitcherBoardRow';
import { SwitcherCovers } from './SwitcherCovers';
import { SwitcherNoteRow } from './SwitcherNoteRow';
import { switcherDetent, switcherListMaxHeight } from './switcher-sheet-height';
import type { SwitcherNote } from './use-home-board-switcher';

const SheetList = BottomSheetFlatList as unknown as ComponentType<FlatListProps<SwitcherItem>>;
/** Above iOS's largest ordinary text size. */
const STACKED_FONT_SCALE = 1.4;
const keyExtractor = (item: SwitcherItem) => item.key;

export type HomeBoardSwitcherSheetViewProps = {
  visible: boolean;
  boards: SwitcherBoards;
  isLoadingOwn: boolean;
  /** They have more boards than `boards` holds. */
  hasMoreOwn: boolean;
  note: SwitcherNote | null;
  /** The app opened it, to ask which board the climber is at. */
  isAsking?: boolean;
  /** A switch that failed. */
  error: string | null;
  onSelect: (board: UserBoard) => void;
  onClose: () => void;
  /** Another sheet took its place. */
  onDisplaced?: () => void;
  /** All boards: search, near you, and adding one. */
  onOpenPicker: () => void;
  onSignIn: () => void;
  onRetry: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** The sheet under Home's board pill: this gym's boards, then the climber's other ones. A tap switches. */
export const HomeBoardSwitcherSheetView = memo(function HomeBoardSwitcherSheetView({
  visible,
  boards,
  isLoadingOwn,
  hasMoreOwn,
  note,
  isAsking = false,
  error,
  onSelect,
  onClose,
  onDisplaced,
  onOpenPicker,
  onSignIn,
  onRetry,
  onFullyDismissed,
  onPresented,
}: HomeBoardSwitcherSheetViewProps) {
  const { t } = useTranslation('feed');
  const { t: tBoards } = useTranslation('boards');
  const bottomInset = useWindowBottomInset();
  const { width, height, fontScale } = useWindowDimensions();
  const isAndroid = Platform.OS === 'android';
  const isStacked = fontScale > STACKED_FONT_SCALE;
  const snapPoints = useMemo(() => {
    const opensAt = switcherDetent({ width, height }, bottomInset);
    return opensAt === null ? LARGE_SNAP_POINTS : [opensAt, ...LARGE_SNAP_POINTS];
  }, [width, height, bottomInset]);
  // The bar, and under it a switch that failed.
  const [headerHeight, setHeaderHeight] = useState(SHEET_TOP_BAR_HEIGHT);
  const listStyle = useMemo(
    () => (isAndroid ? { maxHeight: switcherListMaxHeight({ width, height }, bottomInset, headerHeight) } : undefined),
    [isAndroid, width, height, bottomInset, headerHeight],
  );
  const hasNote = note !== null;
  const items = useMemo(
    () => homeSwitcherItems({ boards, isLoadingOwn, hasMore: hasMoreOwn, hasNote, isStacked }),
    [boards, isLoadingOwn, hasMoreOwn, hasNote, isStacked],
  );

  const renderItem = useCallback(
    ({ item }: { item: SwitcherItem }) => {
      switch (item.type) {
        case 'heading': {
          const resolveTitle = () => {
            if (item.key === 'gymHeading') {
              return item.title;
            }
            return item.title === 'own'
              ? tBoards('mobile.discovery.yourBoardsTitle')
              : t('mobile.home.boardSwitcher.otherBoards');
          };
          return <SwitcherHeading title={resolveTitle()} isUnderCovers={item.title === 'other'} />;
        }
        case 'covers':
          return <SwitcherCovers boards={item.boards} isLoading={item.isLoading} onSelect={onSelect} />;
        case 'board':
          return <SwitcherBoardRow board={item.board} isStacked={isStacked} onSelect={onSelect} />;
        case 'skeleton':
          return <RowSkeleton />;
        case 'more':
          return (
            <View style={styles.more}>
              <TextAction
                label={t('mobile.home.boardSwitcher.allBoards')}
                onPress={onOpenPicker}
                chevron
                testID="home-board-switcher-more"
              />
            </View>
          );
        case 'note':
          return note ? <SwitcherNoteRow note={note} onSignIn={onSignIn} onRetry={onRetry} /> : null;
      }
    },
    [t, tBoards, isStacked, note, onSelect, onOpenPicker, onSignIn, onRetry],
  );

  const header = (
    <>
      <SheetTopBar
        title={isAsking ? tBoards('mobile.gymArrival.whichBoard') : t('mobile.home.boardSwitcher.title')}
        leading={{ kind: 'close', onPress: onClose }}
        trailingAccessory={<FindAndAdd onOpenPicker={onOpenPicker} />}
      />
      {/* Over the list, so it shows wherever the tap was. */}
      <View style={styles.error}>
        <InlineSheetError message={error} visible={visible && error !== null} scope="home-board-switcher" />
      </View>
    </>
  );

  return (
    <ModalSheet
      surfaceSize="list"
      visible={visible}
      snapPoints={snapPoints}
      androidContentSized
      header={header}
      onHeaderLayout={isAndroid ? setHeaderHeight : undefined}
      scrollable={false}
      bodyClearsBottomInset
      onClose={onClose}
      onDisplaced={onDisplaced}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
    >
      <SheetList
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        style={listStyle}
        contentContainerStyle={{ paddingBottom: bottomInset + spacing[6] }}
        testID="home-board-switcher"
      />
    </ModalSheet>
  );
});

/** Search and +, in one capsule where the ✕ has a circle. */
function FindAndAdd({ onOpenPicker }: { onOpenPicker: () => void }) {
  const { t } = useTranslation('feed');
  const { t: tBoards } = useTranslation('boards');
  const { variant, systemColors } = useTheme();
  const { glyphFilled, iconTarget } = topBarFor(variant);
  return (
    <View style={[styles.pair, glyphFilled && { backgroundColor: systemColors.fill, borderRadius: iconTarget / 2 }]}>
      <ChromeIconButton
        icon="search"
        role="action"
        onPress={onOpenPicker}
        accessibilityLabel={t('mobile.home.boardSwitcher.search')}
        style={styles.inPair}
        testID="home-board-switcher-search"
      />
      <ChromeIconButton
        icon="plus"
        role="action"
        onPress={onOpenPicker}
        accessibilityLabel={tBoards('mobile.addBoard.aria')}
        style={styles.inPair}
        testID="home-board-switcher-add"
      />
    </View>
  );
}

function SwitcherHeading({ title, isUnderCovers }: { title: string; isUnderCovers: boolean }) {
  return (
    <Text
      variant="headline"
      emphasized
      accessibilityRole="header"
      style={[styles.heading, isUnderCovers && styles.secondHeading]}
    >
      {title}
    </Text>
  );
}

function RowSkeleton() {
  const { systemColors } = useTheme();
  const color = { backgroundColor: systemColors.fill };
  return (
    <View style={styles.skeletonRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.skeletonArt, color]} />
      <View style={styles.skeletonWords}>
        <View style={[styles.skeletonName, color]} />
        <View style={[styles.skeletonDetail, color]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  error: {
    paddingHorizontal: spacing[4],
  },
  pair: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  inPair: {
    backgroundColor: 'transparent',
  },
  heading: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
    paddingBottom: spacing[2],
  },
  secondHeading: {
    paddingTop: spacing[6],
  },
  more: {
    alignItems: 'flex-start',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: 7,
  },
  skeletonArt: {
    width: SWITCHER_ROW_ART_SIZE,
    height: SWITCHER_ROW_ART_SIZE,
    borderRadius: borderRadius.lg,
  },
  skeletonWords: {
    gap: spacing[2],
  },
  skeletonName: {
    width: 140,
    height: 14,
    borderRadius: 7,
  },
  skeletonDetail: {
    width: 96,
    height: 12,
    borderRadius: 6,
  },
});
