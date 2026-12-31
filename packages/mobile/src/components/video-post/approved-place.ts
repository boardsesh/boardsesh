import type { ApprovedPlace, PlaceToPost } from './use-place-to-post';

/** What the log and the board are right now, as a yes to them. Null while the log has no name yet. */
export function approvedPlace({
  log,
  target,
  board,
  boards,
}: Pick<PlaceToPost, 'log' | 'target' | 'board' | 'boards'>) {
  const approved = log.approve();
  const isBoardOpen = boards !== null && boards.chosenUuid === undefined;
  return (
    approved && ({ log: { ...approved, target }, board, ...(isBoardOpen && { isBoardOpen }) } satisfies ApprovedPlace)
  );
}
