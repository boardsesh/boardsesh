import type { AttemptProject } from '../../lib/attempts/types';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';

/** The logs behind one "Combine repeats" row. */
export const repeatsOf = ({ groupItems }: LogbookGroupUnit) =>
  groupItems && groupItems.length > 1 ? groupItems : undefined;

/** A log the server has not confirmed yet has no id to file videos under. */
export const canFileUnder = ({ uuid }: LogbookGroupUnit) => !uuid.startsWith('temp-');

/** Combined repeats open the climb, never an arbitrary sibling. */
export const logProject = (ascent: LogbookGroupUnit): AttemptProject => ({
  boardName: ascent.boardType,
  climbUuid: ascent.climbUuid,
  climbName: ascent.climbName,
  layoutId: ascent.layoutId,
  angle: ascent.angle,
  isMirror: ascent.isMirror,
  sessionId: ascent.sessionId ?? null,
  tickUuid: repeatsOf(ascent) ? null : ascent.uuid,
});
