import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { BoardThumbnail } from '../../boards/BoardThumbnail';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { SwitcherBoard } from './home-switcher-boards';
import { switcherBoardLabel } from './switcher-board-label';
import { SwitcherBoardDetail } from './SwitcherBoardDetail';

export const SWITCHER_ROW_ART_SIZE = 54;
const ROW_PADDING = 7;
/** With a name of one line. */
export const SWITCHER_ROW_HEIGHT = SWITCHER_ROW_ART_SIZE + 2 * ROW_PADDING;
const CHECK_SIZE = 20;

/** One board of the list. The whole row switches to it, so it has no chevron. */
export const SwitcherBoardRow = memo(function SwitcherBoardRow({
  board,
  isStacked,
  onSelect,
}: {
  board: SwitcherBoard;
  /** Large text: the place may take a second line. */
  isStacked: boolean;
  onSelect: (board: UserBoard) => void;
}) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onSelect(board.board), [onSelect, board.board]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={switcherBoardLabel(board)}
      accessibilityState={{ selected: board.isCurrent }}
      style={styles.row}
      testID="home-board-switcher-row"
    >
      <BoardThumbnail board={board.board} size={SWITCHER_ROW_ART_SIZE} shape="cover" />
      <View style={styles.words}>
        <Text variant="body" color={board.isCurrent ? systemColors.accent : systemColors.label} numberOfLines={2}>
          {board.name}
        </Text>
        <SwitcherBoardDetail board={board} variant="subheadline" hasCheck={false} placeLines={isStacked ? 2 : 1} />
      </View>
      {board.isCurrent ? <Icon name="check.small" size={CHECK_SIZE} color={systemColors.accent} /> : null}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: ROW_PADDING,
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
});
