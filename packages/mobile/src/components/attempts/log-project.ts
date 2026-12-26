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

/** The climb a log is shown on. */
export type LoggedClimb = { boardName: string; layoutId: number | null; uuid: string; name: string };

/** The same for a log on the climb's own page, whose rows carry no session. */
export const logOnClimb = (
  climb: LoggedClimb,
  log: { uuid: string; angle: number; isMirror: boolean },
): AttemptProject => ({
  boardName: climb.boardName,
  climbUuid: climb.uuid,
  climbName: climb.name,
  layoutId: climb.layoutId,
  angle: log.angle,
  isMirror: log.isMirror,
  sessionId: null,
  tickUuid: log.uuid,
});
