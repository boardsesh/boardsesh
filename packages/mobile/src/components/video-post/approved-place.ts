import type { ApprovedPlace, PlaceToPost } from './use-place-to-post';

/** The same board, the same size of wall, or neither. */
export const isSamePlace = (
  before: Pick<ApprovedPlace, 'board' | 'wallSize'> | null,
  now: Pick<ApprovedPlace, 'board' | 'wallSize'>,
) =>
  (before?.board?.uuid ?? null) === (now.board?.uuid ?? null) &&
  (before?.wallSize?.id ?? null) === (now.wallSize?.id ?? null);

/** What the log and the board are right now, as a yes to them. Null while the log has no name yet. */
export function approvedPlace({
  log,
  target,
  board,
  wallSize,
  isBoardOpen,
  isBoardLeftOpen,
}: Pick<PlaceToPost, 'log' | 'target' | 'board' | 'wallSize' | 'isBoardOpen' | 'isBoardLeftOpen'>) {
  const approved = log.approve();
  return (
    approved &&
    ({
      log: { ...approved, target },
      board,
      wallSize,
      ...(isBoardOpen && { isBoardOpen }),
      ...(isBoardLeftOpen && { isBoardLeftOpen }),
    } satisfies ApprovedPlace)
  );
}
