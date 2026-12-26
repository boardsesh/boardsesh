import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';

/** A save on the signed-in climber's Climb later list. */
export const saveOf = (climbUuid: string, boardType = 'kilter'): ClimbLaterSave => ({
  boardType,
  climbUuid,
  angle: 40,
  isMirror: false,
  savedAt: '2026-12-01T10:00:00.000Z',
});

/** Makes `saves` the whole list, as a finished read does. */
export const loadSaves = (...saves: ClimbLaterSave[]) =>
  climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp());

export { climbLaterStore };
