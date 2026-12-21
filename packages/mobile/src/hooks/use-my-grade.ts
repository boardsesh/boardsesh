import type { LogbookEntry } from '@boardsesh/board-react';
import { useMemo } from 'react';
import { logbookClimbAngleKey, useOptionalBoardActions, useOptionalBoardLogbook } from '@boardsesh/board-react';
import { clampToBoulderScale, pickLatestGradedTick } from '@boardsesh/logbook';
import { usePersonalGradesActive } from './use-personal-grades';
import { useLocalMyGrade } from './use-local-my-grade';
import { useClimbListTickDisplay } from '../providers/climb-list-tick-display-context';

/**
 * What the app knows about the climber's own grade for one climb at one angle.
 *
 * `unknown` is a distinct state from `none` on purpose: an empty
 * `logbookByClimbAngle` bucket is ambiguous until the fetch for that uuid
 * lands, and reading it as "never graded" would flash the crowd's number and
 * then swap it. Callers render `unknown` exactly like `none` — today's output —
 * but must not persist or act on it. Treating an unfetched bucket as "no
 * history" is what let a repeat ascent be offered as a Flash (#3940).
 */
export type MyGrade =
  | { status: 'unknown' }
  | { status: 'none' }
  // `climbedAt` is null when the grade came from a search row, which carries the
  // number but not the tick it came from.
  | { status: 'set'; difficultyId: number; climbedAt: string | null };

// A backdated edit may own today's grade. A null with a decision time
// withdraws it, so do not search earlier tick snapshots in that case.
function currentGrade(entries: readonly LogbookEntry[] | undefined) {
  let newest = null;
  let hasCompleteOpinion = false;
  let hasPartialOpinion = false;
  for (const { currentOpinion } of entries ?? []) {
    if (!currentOpinion) {
      continue;
    }
    if (currentOpinion.partial) {
      hasPartialOpinion = true;
    } else {
      hasCompleteOpinion = true;
    }
    const changedAt = currentOpinion.difficultyUpdatedAt;
    if (changedAt && (!newest || Date.parse(changedAt) > Date.parse(newest.climbed_at))) {
      newest = { difficulty: currentOpinion.difficulty, climbed_at: changedAt };
    }
  }
  if (newest || hasCompleteOpinion) {
    return newest;
  }
  // With only a partial stars decision, the grade can still be on a search
  // row or in SQLite. Never promote the saved tick's snapshot to a new vote.
  const legacyEntries = hasPartialOpinion ? entries?.filter((entry) => !entry.currentOpinion) : entries;
  return legacyEntries?.length ? pickLatestGradedTick(legacyEntries) : undefined;
}

const UNKNOWN: MyGrade = { status: 'unknown' };
const NONE: MyGrade = { status: 'none' };

export type UseMyGradeOptions = {
  /**
   * The `myDifficulty` the search row arrived with (#4828), or `undefined` when
   * the search did not project one. The server and the on-device search both
   * project it whenever they filtered or sorted by the climber's grade, so it is
   * exactly the number that placed the row. A provider can supply it without
   * a tick, even after an empty logbook response.
   */
  rowDifficulty?: number | null;
  /**
   * Check the device for decisions newer than the queue snapshot. One SQLite lookup per call, so this
   * is for single-climb surfaces (the play drawer), never per list row.
   */
  localFallback?: boolean;
  /** Current Kilter grade fetched for a single-climb view without a tick. */
  standalone?: { difficulty: number | null; difficultyUpdatedAt: string | null } | null;
};

/**
 * The grade this climber last gave a climb at this angle, or nothing when they
 * never graded it. Drives the "your grade wins" rule on climb rows and the play
 * drawer header (#4796, #4828).
 *
 * Reads the pre-grouped `logbookByClimbAngle` index that `BoardProvider` builds
 * once per logbook change, so a row costs one `Map.get` plus a scan of its own
 * handful of ticks — never `logbook.filter(...)`, which made the climbs list
 * O(rows × logbook) on every merge. Same index and same shape as the sibling
 * `useAscentStatus`.
 *
 * Angle is part of the key because grades are per-angle: a V9 you gave at 40°
 * says nothing about the same climb at 30°, and must not colour or sort it.
 *
 * Mirror is deliberately NOT part of the key. `logbookClimbAngleKey` carries no
 * `is_mirror`, and your opinion of how hard a climb is stays your opinion
 * whether you climbed it mirrored or not. (Ascent *status* still splits on
 * mirror — that is a different question about what you did, not how hard it is.)
 *
 * The grade comes back CLAMPED to the boulder scale, through the same shared
 * helper the server and the local SQLite mirror clamp with. Ticks written today
 * are already bounded, but a legacy or imported row can carry a difficulty off
 * the scale — and an unclamped display half would then show one grade while the
 * list filtered and sorted the row by another. That mismatch is the whole defect
 * #4828 exists to close, so the two halves read the same number or neither does.
 *
 * The logbook wins when it has a decision. The drawer checks the device
 * before using a queue snapshot. Lists use the search row's `myDifficulty`
 * or the local tick batch without per-row queries.
 * The network logbook is never persisted, so
 * offline these fallbacks keep the displayed grade consistent with the
 * climber's own grade used by on-device filtering and sorting.
 */
export function useMyGrade(climbUuid: string, angle: number, options: UseMyGradeOptions = {}): MyGrade {
  const { rowDifficulty, localFallback = false, standalone } = options;
  const logbook = useOptionalBoardLogbook();
  const display = useClimbListTickDisplay();
  const displayEntries = display?.entriesByClimbAngle.get(logbookClimbAngleKey(climbUuid, angle));
  const displayCovered = display?.coveredClimbUuids.has(climbUuid) ?? false;
  // Depend on the BOOLEAN, not the context object. `logbook` is the volatile
  // half of the board context — a new reference on every tick merge — and it is
  // only ever read here as a null check. `entries` already carries the real data
  // dependency, and for the many rows with no ticks at this angle it stays
  // `undefined` across a merge, so this keeps their memo from recomputing at all.
  const hasLogbook = logbook != null;
  const entries = logbook?.logbookByClimbAngle.get(logbookClimbAngleKey(climbUuid, angle));
  const isFetched = logbook?.fetchedLogbookClimbUuids.has(climbUuid) ?? false;
  // The setting is read HERE, at the one seam every display surface shares,
  // rather than at each of them. The query half reads the same resolution, and
  // the two must move together: a state where rows kept showing your grade
  // while the filter and sort reverted would put a V10 row behind a V0 filter —
  // precisely the defect #4828 is about. Reading one seam makes that impossible
  // to get wrong; reading three call sites would not.
  const personalGradesEnabled = usePersonalGradesActive();
  const boardName = useOptionalBoardActions()?.boardName ?? null;
  const logbookResolved = hasLogbook && isFetched;
  // A standalone Kilter opinion has no tick to carry it. A fetched empty
  // bucket rules out historical ticks, but says nothing about that opinion.
  const logbookGrade = useMemo(
    () => (logbookResolved && personalGradesEnabled ? currentGrade(entries) : undefined),
    [entries, logbookResolved, personalGradesEnabled],
  );
  const localGrade = useLocalMyGrade(
    climbUuid,
    boardName,
    angle,
    personalGradesEnabled && localFallback && logbookGrade === undefined,
    !logbookResolved && rowDifficulty === undefined && !displayCovered,
  );

  return useMemo<MyGrade>(() => {
    // Turned off: report the same "never graded it" every surface already
    // handles, so all of them fall back to the crowd's number together.
    if (!personalGradesEnabled) {
      return NONE;
    }
    // The logbook is the freshest source — it carries an optimistic tick the
    // moment it is saved. Its null opinion also overrides a stale search grade.
    if (logbookGrade !== undefined) {
      if (logbookGrade?.difficulty == null) {
        return NONE;
      }
      return {
        status: 'set',
        difficultyId: clampToBoulderScale(logbookGrade.difficulty),
        climbedAt: logbookGrade.climbed_at,
      };
    }
    if (standalone) {
      return standalone.difficulty == null
        ? NONE
        : {
            status: 'set',
            difficultyId: clampToBoulderScale(standalone.difficulty),
            climbedAt: standalone.difficultyUpdatedAt,
          };
    }
    // A queue entry can outlive a move or deletion of the final tick. Its
    // projected grade is just a fallback if the mirror has no answer.
    if (localGrade !== undefined) {
      if (localGrade === null) {
        return NONE;
      }
      return {
        status: 'set',
        difficultyId: clampToBoulderScale(localGrade.difficulty),
        climbedAt: localGrade.climbedAt,
      };
    }
    // Never let an older search result undo an explicit withdrawal.
    const displayGrade = logbookResolved ? null : currentGrade(displayEntries);
    if (displayGrade?.difficulty === null) {
      return NONE;
    }
    // Next, the number the search row was filtered and sorted by.
    if (rowDifficulty !== undefined) {
      if (rowDifficulty === null) {
        return NONE;
      }
      return { status: 'set', difficultyId: clampToBoulderScale(rowDifficulty), climbedAt: null };
    }
    if (displayGrade?.difficulty != null) {
      return {
        status: 'set',
        difficultyId: clampToBoulderScale(displayGrade.difficulty),
        climbedAt: displayGrade.climbed_at,
      };
    }
    return logbookResolved || displayCovered ? NONE : UNKNOWN;
  }, [
    personalGradesEnabled,
    logbookGrade,
    logbookResolved,
    rowDifficulty,
    displayEntries,
    displayCovered,
    localGrade,
    standalone,
  ]);
}
