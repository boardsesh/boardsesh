import type { PickerTopBoard, PickerTopView } from './picker-top-view';

/**
 * The picker's top without the boards its first row already shows (`use-picker-gym-row.ts`). At {gym} goes when that
 * leaves it empty, which is what it does for the gym of the row. The scan's own notices stay.
 */
export function pickerTopBelowGymRow(
  view: PickerTopView<PickerTopBoard>,
  shownAbove: ReadonlySet<string> | undefined,
): PickerTopView<PickerTopBoard> {
  if (!shownAbove || shownAbove.size === 0) {
    return view;
  }
  const { content } = view;
  const isAbove = ({ board }: PickerTopBoard) => shownAbove.has(board.uuid);
  if (content.kind === 'hero') {
    return isAbove(content.board) ? { ...view, content: { kind: 'none' } } : view;
  }
  if (content.kind !== 'at_gym') {
    return view;
  }
  const rows = content.rows.filter((row) => !isAbove(row));
  if (rows.length === content.rows.length) {
    return view;
  }
  return { ...view, content: rows.length > 0 ? { ...content, rows } : { kind: 'none' } };
}
