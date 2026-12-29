import { memo, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { StyleSheet, View, type FlatListProps, type TextInputProps } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import type { GymPickEditorBoard, GymPickOptionForEditor } from '@boardsesh/graphql/operations';
import { useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { hapticLight } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { AccessibleBottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { ActivityIndicator } from '../ActivityIndicator';
import { ArtRow } from '../ArtRow';
import { ModalSheet } from '../ModalSheet';
import { SearchField } from '../SearchField';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCardView';
import { DiscoveryBoardArt } from '../board-discovery/DiscoveryBoardArt';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { groupedCellPosition } from '../gym-page/gym-page-view-model';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { GymPickListStep } from './GymPickListStep';

/** One gym board staff can pick lists for: its row in step 1 and the board a pick binds. */
export type GymPickBoardChoice = {
  item: DiscoveryBoardItem;
  board: GymPickEditorBoard;
};

type GymPickAddSheetProps = {
  visible: boolean;
  onClose: () => void;
  gymUuid: string;
  /** The gym's boards, spray walls left out. */
  boards: readonly GymPickBoardChoice[];
  boardsLoading: boolean;
  picked: ReadonlySet<string>;
  onAdd: (option: GymPickOptionForEditor, board: GymPickEditorBoard) => void;
};

const boardKey = (choice: GymPickBoardChoice) => choice.board.uuid;
const BoardList = BottomSheetFlatList as ComponentType<FlatListProps<GymPickBoardChoice>>;
const SheetSearchInput = AccessibleBottomSheetTextInput as ComponentType<TextInputProps>;

/**
 * "Add a list": step 1 asks which board, step 2 lists the public lists that
 * light on it. The top bar follows the sheet rules: Cancel leading on step 1,
 * a back chevron on step 2, and nothing to confirm, because a tap on a list
 * adds it and closes the sheet.
 */
export const GymPickAddSheet = memo(function GymPickAddSheet({
  visible,
  onClose,
  gymUuid,
  boards,
  boardsLoading,
  picked,
  onAdd,
}: GymPickAddSheetProps) {
  const { t } = useTranslation('boards');
  const bottomInset = useWindowBottomInset();
  const [boardUuid, setBoardUuid] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const { debouncedSearchQuery } = useDebouncedSearchQuery(searchText);
  const chosen = useMemo(() => boards.find((choice) => choice.board.uuid === boardUuid) ?? null, [boards, boardUuid]);

  // Every opening starts at the board question with an empty search.
  useEffect(() => {
    if (visible) {
      setBoardUuid(null);
      setSearchText('');
    }
  }, [visible]);

  const goBack = useCallback(() => {
    setBoardUuid(null);
    setSearchText('');
  }, []);

  const handlePick = useCallback(
    (option: GymPickOptionForEditor) => {
      if (chosen) {
        onAdd(option, chosen.board);
      }
    },
    [chosen, onAdd],
  );

  const renderBoard = useCallback<NonNullable<FlatListProps<GymPickBoardChoice>['renderItem']>>(
    ({ item: choice, index }) => (
      <BoardChoiceRow choice={choice} position={groupedCellPosition(index, boards.length)} onChoose={setBoardUuid} />
    ),
    // `boards` is the data itself; its count decides each row's corners.
    [boards],
  );

  const boardListContent = useMemo(
    () => [styles.boardListContent, { paddingBottom: bottomInset + spacing[4] }],
    [bottomInset],
  );

  const header = chosen ? (
    <View>
      <SheetTopBar
        title={t('mobile.gymPicksEditor.sheet.listStepTitle', { board: chosen.item.title })}
        leading={{ kind: 'back', onPress: goBack }}
      />
      <View style={styles.search}>
        <SearchField
          value={searchText}
          onChangeText={setSearchText}
          placeholder={t('mobile.gymPicksEditor.sheet.searchPlaceholder')}
          clearAccessibilityLabel={t('mobile.gymPicksEditor.sheet.clearSearch')}
          inputComponent={SheetSearchInput}
        />
      </View>
    </View>
  ) : (
    <SheetTopBar
      title={t('mobile.gymPicksEditor.sheet.boardStepTitle')}
      leading={{ kind: 'cancel', onPress: onClose }}
    />
  );

  const resolveBody = () => {
    if (chosen) {
      return (
        <GymPickListStep
          key={chosen.board.uuid}
          gymUuid={gymUuid}
          boardUuid={chosen.board.uuid}
          boardType={chosen.board.boardType}
          search={debouncedSearchQuery}
          picked={picked}
          onPick={handlePick}
        />
      );
    }
    return (
      <BoardList
        style={styles.list}
        contentContainerStyle={boardListContent}
        data={boards as GymPickBoardChoice[]}
        keyExtractor={boardKey}
        renderItem={renderBoard}
        ListEmptyComponent={
          <View style={styles.state}>
            {boardsLoading ? (
              <ActivityIndicator />
            ) : (
              <Text variant="subheadline" tone="secondary" style={styles.stateText}>
                {t('mobile.gymPicksEditor.sheet.noBoards')}
              </Text>
            )}
          </View>
        }
      />
    );
  };

  return (
    <ModalSheet
      surfaceSize="list"
      visible={visible}
      onClose={onClose}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable={false}
      bodyClearsBottomInset
      header={header}
    >
      {resolveBody()}
    </ModalSheet>
  );
});

const BoardChoiceRow = memo(function BoardChoiceRow({
  choice,
  position,
  onChoose,
}: {
  choice: GymPickBoardChoice;
  position: ReturnType<typeof groupedCellPosition>;
  onChoose: (boardUuid: string) => void;
}) {
  const { item, board } = choice;
  const art = useMemo(() => <DiscoveryBoardArt item={item} size="compact" />, [item]);
  const handlePress = useCallback(() => {
    hapticLight();
    onChoose(board.uuid);
  }, [onChoose, board.uuid]);
  return (
    <InsetGroupedCell position={position} separatorInset="compact">
      <ArtRow
        art={art}
        artSize="compact"
        title={item.title}
        titleVariant="body"
        subtitle={item.subtitle ?? undefined}
        accessory="chevron"
        onPress={handlePress}
        testID={`gym-pick-board-${board.uuid}`}
      />
    </InsetGroupedCell>
  );
});

const styles = StyleSheet.create({
  list: { flex: 1 },
  boardListContent: { paddingTop: spacing[2] },
  search: { paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  state: { alignItems: 'center', paddingHorizontal: spacing[6], paddingVertical: spacing[8] },
  stateText: { textAlign: 'center' },
});
