/**
 * What an opener can ask the board picker to lead with: a gym's boards side by side (`use-picker-gym-row.ts`).
 * Route params, so they belong to that one opening and go with it.
 */
export type PickerGymRowParams = {
  /** The gym. Without it, the gym of the first board in `rowBoards` that has one. */
  rowGym?: string;
  /** The boards that come first in the row, by uuid, with a comma between them. */
  rowBoards?: string;
};

export type PickerGymRowRequest = { gymUuid: string | null; leadUuids: readonly string[] };

export function pickerGymRowParams({ gymUuid, leadUuids }: PickerGymRowRequest): PickerGymRowParams {
  return { ...(gymUuid ? { rowGym: gymUuid } : null), rowBoards: leadUuids.join(',') };
}

/** Null when the opener asked for no row. */
export function readPickerGymRow({ rowGym, rowBoards }: PickerGymRowParams): PickerGymRowRequest | null {
  const leadUuids = typeof rowBoards === 'string' ? rowBoards.split(',').filter(Boolean) : [];
  const gymUuid = typeof rowGym === 'string' && rowGym ? rowGym : null;
  return gymUuid || leadUuids.length > 0 ? { gymUuid, leadUuids } : null;
}
