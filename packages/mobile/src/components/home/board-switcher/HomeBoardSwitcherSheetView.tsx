import { memo, useCallback, useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, useWindowDimensions, type FlatListProps } from 'react-native';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useWindowBottomInset } from '../../../hooks/use-window-bottom-inset';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { topBarFor } from '../../../theme/top-bar';
import { ChromeIconButton } from '../../ChromeIconButton';
import { InlineSheetError } from '../../InlineSheetError';
import { ModalSheet } from '../../ModalSheet';
import { BottomSheetFlatList } from '../../sheet-presentation';
import { MEDIUM_LARGE_SNAP_POINTS } from '../../sheet-snap-points';
import { SheetTopBar } from '../../SheetTopBar';
import { Text } from '../../Text';
import type { SwitcherBoards } from './home-switcher-boards';
import { homeSwitcherItems, type SwitcherItem } from './home-switcher-items';
import { SwitcherBoardRow, SWITCHER_ROW_ART_SIZE } from './SwitcherBoardRow';
import { SwitcherCovers } from './SwitcherCovers';
import { SwitcherNoteRow } from './SwitcherNoteRow';
import type { SwitcherNote } from './use-home-board-switcher';

const SheetList = BottomSheetFlatList as unknown as ComponentType<FlatListProps<SwitcherItem>>;
/** Above iOS's largest ordinary text size. */
const STACKED_FONT_SCALE = 1.4;
const keyExtractor = (item: SwitcherItem) => item.key;

export type HomeBoardSwitcherSheetViewProps = {
  visible: boolean;
  boards: SwitcherBoards;
  isLoadingOwn: boolean;
  note: SwitcherNote | null;
  /** The app opened it, to ask which board the climber is at. */
  isAsking?: boolean;
  /** A switch that failed. */
  error: string | null;
  onSelect: (board: UserBoard) => void;
  onClose: () => void;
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
  note,
  isAsking = false,
  error,
  onSelect,
  onClose,
  onOpenPicker,
  onSignIn,
  onRetry,
  onFullyDismissed,
  onPresented,
}: HomeBoardSwitcherSheetViewProps) {
  const { t } = useTranslation('feed');
  const { t: tBoards } = useTranslation('boards');
  const bottomInset = useWindowBottomInset();
  const isStacked = useWindowDimensions().fontScale > STACKED_FONT_SCALE;
  const hasNote = note !== null;
  const items = useMemo(
    () => homeSwitcherItems({ boards, isLoadingOwn, hasNote, isStacked }),
    [boards, isLoadingOwn, hasNote, isStacked],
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
        case 'note':
          return note ? <SwitcherNoteRow note={note} onSignIn={onSignIn} onRetry={onRetry} /> : null;
      }
    },
    [t, tBoards, isStacked, note, onSelect, onSignIn, onRetry],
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
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      header={header}
      scrollable={false}
      bodyClearsBottomInset
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
    >
      <SheetList
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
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
