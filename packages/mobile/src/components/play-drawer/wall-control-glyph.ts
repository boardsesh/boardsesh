import type { WallControlState } from './wall-control';

/**
 * The glyph at the wall button's leading edge: the transfer arrows for Switch
 * to {board} (#8510), the trophy while a comp holds the board (slice 7 of
 * #8916), else the bulb, filled while this climber holds the board.
 */
export function wallControlGlyph(
  state: WallControlState,
  holdsBoard: boolean,
): 'transfer' | 'trophy' | 'lightbulb' | 'lightbulb.fill' {
  if (state === 'switch_board') {
    return 'transfer';
  }
  if (state === 'comp') {
    return 'trophy';
  }
  return holdsBoard ? 'lightbulb.fill' : 'lightbulb';
}
