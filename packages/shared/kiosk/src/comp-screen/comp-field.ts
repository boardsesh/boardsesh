/**
 * The field on a comp TV: one column per division with who is still in, their
 * lives, who is on the mat, and an OUT stack. Names take the largest size that
 * fits, from 10vh (four or fewer left) down to 4vh (a full field of 22).
 */
import { entrantLabel, gradeAtPosition, labelLength, type CategoryIndex } from './comp-lookup';
import {
  COMP_NAME_SIZES_VH,
  type CompCall,
  type CompEntrantLabel,
  type CompField,
  type CompFieldColumn,
  type CompFieldRow,
  type CompNameSizeVh,
  type CompOutRow,
} from './screen-model-types';
import type { CompLiveEntrant, CompPublicDivision, CompPublicEntrant } from './snapshot-types';

/**
 * The field panel on a 16:9 screen, in vh and in em of the name size.
 * `comp-field.module.css` lays the panel out with the same numbers: change
 * both together.
 */
export const COMP_FIELD_GEOMETRY = {
  columnWidthVh: 54,
  finalWidthVh: 111,
  columnRowsHeightVh: 44,
  finalRowsHeightVh: 42,
  columnLineHeight: 1.2,
  finalLineHeight: 1.05,
  /** Average width of a name character, bold sans. */
  charWidthEm: 0.56,
  /** The on-mat / through marker plus the two gaps around the name. */
  rowChromeEm: 1.7,
  lifeEm: 0.55,
  lifeGapEm: 0.18,
} as const;

/** At most this many climbers have started a climb when the field goes to one wide column. */
export const COMP_FINAL_FIELD_SIZE = 4;
/** OUT rows shown per division before "+ N more". */
export const COMP_OUT_ROWS_VISIBLE = 2;

export type CompFieldLayout = CompField['layout'];

function lineHeight(layout: CompFieldLayout): number {
  return layout === 'final' ? COMP_FIELD_GEOMETRY.finalLineHeight : COMP_FIELD_GEOMETRY.columnLineHeight;
}

/** How many name rows one column (or the whole final column) holds at a size. */
export function compRowCapacity(layout: CompFieldLayout, sizeVh: CompNameSizeVh): number {
  const height = layout === 'final' ? COMP_FIELD_GEOMETRY.finalRowsHeightVh : COMP_FIELD_GEOMETRY.columnRowsHeightVh;
  return Math.floor(height / (sizeVh * lineHeight(layout)));
}

/** Whether a row with a name of `nameLength` characters and `lives` pips fits the column width. */
export function compRowFitsWidth(
  layout: CompFieldLayout,
  sizeVh: CompNameSizeVh,
  nameLength: number,
  lives: number,
): boolean {
  const geometry = COMP_FIELD_GEOMETRY;
  const pips = Math.max(1, lives);
  const rowEm =
    geometry.rowChromeEm + nameLength * geometry.charWidthEm + pips * geometry.lifeEm + (pips - 1) * geometry.lifeGapEm;
  const width = layout === 'final' ? geometry.finalWidthVh : geometry.columnWidthVh;
  return rowEm * sizeVh <= width;
}

/**
 * The largest name size at which `rowCount` rows and the longest name fit.
 * Falls back to the smallest size: the rest of the field then goes behind
 * "+ N more", and an over-long name ellipsizes rather than overflowing.
 */
export function pickCompNameSize(
  layout: CompFieldLayout,
  rowCount: number,
  longestNameLength: number,
  lives: number,
): CompNameSizeVh {
  const fitting = COMP_NAME_SIZES_VH.find(
    (sizeVh) =>
      compRowCapacity(layout, sizeVh) >= rowCount && compRowFitsWidth(layout, sizeVh, longestNameLength, lives),
  );
  return fitting ?? COMP_NAME_SIZES_VH[COMP_NAME_SIZES_VH.length - 1];
}

interface DivisionEntrants {
  division: CompPublicDivision;
  /** In the running on this climb, by running order. */
  running: { entrant: CompPublicEntrant; live: CompLiveEntrant }[];
  out: { entrant: CompPublicEntrant; live: CompLiveEntrant }[];
  waitingCount: number;
  /** Running plus those who went out on the live climb: held for the whole climb. */
  startedThisClimb: CompEntrantLabel[];
}

function collectDivision(index: CategoryIndex, division: CompPublicDivision): DivisionEntrants {
  const liveRungUuid = index.live?.liveRung?.rungUuid ?? null;
  const members = index.category.entrants
    .filter((entrant) => entrant.divisionUuid === division.uuid)
    .sort((left, right) => left.runningOrder - right.runningOrder)
    .flatMap((entrant) => {
      const live = index.liveEntrantsByUuid.get(entrant.uuid);
      return live ? [{ entrant, live }] : [];
    });
  const running = members.filter(({ live }) => live.status === 'in' || live.status === 'through');
  const out = members.filter(({ live }) => live.status === 'out');
  const outThisClimb = out.filter(({ live }) => liveRungUuid !== null && live.outRungUuid === liveRungUuid);
  return {
    division,
    running,
    out,
    waitingCount: members.filter(({ live }) => live.status === 'waiting').length,
    startedThisClimb: [...running, ...outThisClimb].map(({ entrant }) => entrantLabel(entrant)),
  };
}

/** Keeps the climber on the mat and the next two visible, then fills by running order. */
function visibleRows(rows: CompFieldRow[], capacity: number, pinnedUuids: ReadonlySet<string>): CompFieldRow[] {
  if (rows.length <= capacity) {
    return rows;
  }
  const slots = Math.max(1, capacity - 1);
  const pinned = rows.filter((row) => pinnedUuids.has(row.entrant.entrantUuid)).slice(0, slots);
  const keep = new Set(pinned.map((row) => row.entrant.entrantUuid));
  for (const row of rows) {
    if (keep.size >= slots) {
      break;
    }
    keep.add(row.entrant.entrantUuid);
  }
  return rows.filter((row) => keep.has(row.entrant.entrantUuid));
}

function outRows(index: CategoryIndex, collected: DivisionEntrants, call: CompCall | null): CompOutRow[] {
  return collected.out
    .map(({ entrant, live }): CompOutRow => {
      const standing = index.standingsByEntrantUuid.get(entrant.uuid);
      return {
        entrant: entrantLabel(entrant),
        place: standing?.place ?? null,
        sharedPlace: standing?.sharedPlace ?? false,
        gradeReached: gradeAtPosition(index.category, live.highestToppedPosition),
        justOut: call?.kind === 'out' && call.entrant.entrantUuid === entrant.uuid,
      };
    })
    .sort(
      (left, right) =>
        (left.place ?? Number.MAX_SAFE_INTEGER) - (right.place ?? Number.MAX_SAFE_INTEGER) ||
        left.entrant.runningOrder - right.entrant.runningOrder,
    );
}

export function buildCompField(
  index: CategoryIndex,
  options: { call: CompCall | null; markOnMat: boolean },
): CompField {
  const live = index.live;
  const lives = index.category.lives;
  const collected = index.divisions.map((division) => collectDivision(index, division));
  const totalStarted = collected.reduce((sum, division) => sum + division.startedThisClimb.length, 0);
  const layout: CompFieldLayout = totalStarted > 0 && totalStarted <= COMP_FINAL_FIELD_SIZE ? 'final' : 'columns';
  const rowCount =
    layout === 'final' ? totalStarted : Math.max(0, ...collected.map((division) => division.startedThisClimb.length));
  const longestName = Math.max(0, ...collected.flatMap((division) => division.startedThisClimb.map(labelLength)));
  const nameSizeVh = pickCompNameSize(layout, rowCount, longestName, lives);
  const capacity = compRowCapacity(layout, nameSizeVh);
  const upNow = options.markOnMat ? (live?.upNow ?? null) : null;
  const pinned = new Set([upNow, ...(live?.upNext ?? [])].filter((uuid): uuid is string => uuid !== null));

  const columns = collected.map((division): CompFieldColumn => {
    const rows = division.running.map(({ entrant, live: liveEntrant }): CompFieldRow => ({
      entrant: entrantLabel(entrant),
      lives: { left: Math.max(0, Math.min(lives, liveEntrant.livesLeft)), total: lives },
      onMat: upNow === entrant.uuid,
      through: liveEntrant.status === 'through',
    }));
    const shown = layout === 'final' ? rows : visibleRows(rows, capacity, pinned);
    const out = outRows(index, division, options.call);
    return {
      divisionUuid: division.division.uuid,
      divisionName: division.division.name,
      stillInCount: rows.length,
      rows: shown,
      hiddenRowCount: rows.length - shown.length,
      out: out.slice(0, COMP_OUT_ROWS_VISIBLE),
      hiddenOutCount: Math.max(0, out.length - COMP_OUT_ROWS_VISIBLE),
      joinsAtClimb: rows.length === 0 && division.waitingCount > 0 ? division.division.startRungPosition : null,
    };
  });

  return { layout, nameSizeVh, columns };
}
