import type { UserBoard } from '@boardsesh/shared-schema';

/**
 * What an opener can ask the board picker to lead with: a gym's boards side by side (`use-picker-gym-row.ts`).
 * Route params, so they belong to that one opening and go with it.
 */
export type PickerGymRowParams = {
  /** The gym. Without it, the gym of the first board in `rowBoards` that has one. */
  rowGym?: string;
  /** The boards that come first in the row, by uuid, with a comma between them. */
  rowBoards?: string;
  /** The question's id, when the picker asks which of `rowBoards` the climber is at (`picker-question.ts`). */
  rowAsks?: string;
};

export type PickerGymRowRequest = {
  gymUuid: string | null;
  leadUuids: readonly string[];
  /**
   * The app opened the picker, to ask which of these boards the climber is at: "Which board?". They all fit, so each
   * one shows, whatever gym it is listed at, and the row is there for a single board and at any text size too.
   * The id is from `nextPickerQuestion`.
   */
  question?: string;
};

export function pickerGymRowParams({ gymUuid, leadUuids, question }: PickerGymRowRequest): PickerGymRowParams {
  return {
    ...(gymUuid ? { rowGym: gymUuid } : null),
    rowBoards: leadUuids.join(','),
    ...(question ? { rowAsks: question } : null),
  };
}

/** Null when the opener asked for no row. */
export function readPickerGymRow({ rowGym, rowBoards, rowAsks }: PickerGymRowParams): PickerGymRowRequest | null {
  const leadUuids = typeof rowBoards === 'string' ? rowBoards.split(',').filter(Boolean) : [];
  const gymUuid = typeof rowGym === 'string' && rowGym ? rowGym : null;
  if (!gymUuid && leadUuids.length === 0) {
    return null;
  }
  return { gymUuid, leadUuids, ...(typeof rowAsks === 'string' && rowAsks ? { question: rowAsks } : null) };
}

let loadedBoards: readonly UserBoard[] = [];

/** The boards an opener has in hand. Params are text, so these go beside them. Replaced by the next opening. */
export function keepLoadedRowBoards(boards: readonly UserBoard[]): void {
  loadedBoards = boards;
}

/** The ones among `leadUuids`, for a row that has them from its first frame. */
export const loadedRowBoards = (leadUuids: readonly string[]): UserBoard[] =>
  loadedBoards.filter(({ uuid }) => leadUuids.includes(uuid));
