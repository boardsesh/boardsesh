import type { ApprovedPlace, PlaceToPost } from './use-place-to-post';

/** What the log and the board are right now, as a yes to them. Null while the log has no name yet. */
export function approvedPlace({ log, target, board }: Pick<PlaceToPost, 'log' | 'target' | 'board'>) {
  const approved = log.approve();
  return approved && ({ log: { ...approved, target }, board } satisfies ApprovedPlace);
}
