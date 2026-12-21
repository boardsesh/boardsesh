/**
 * A comp in the shape of Sandbox's TB2 Comp (12 Dec 2026): three categories
 * back to back on one Tension Board 2, 3 lives, a Women and an Open podium in
 * each. Names are invented. Times are built in the local time zone, so a
 * screen in any zone reads "doors 2 PM".
 */
import type { FixtureCategory, FixtureEntrant, FixtureRung } from './simulate';

/** Deterministic uuid-shaped ids: group 1 categories, 2 divisions, 3 rungs, 4 entrants. */
export function fixtureUuid(group: number, index: number): string {
  return `00000000-0000-4000-8${String(group).padStart(3, '0')}-${String(index).padStart(12, '0')}`;
}

/** Local wall-clock time on comp day, 12 December 2026, as ISO 8601. */
export function compDayTime(hours: number, minutes = 0, day = 12): string {
  return new Date(2026, 11, day, hours, minutes).toISOString();
}

export const SANDBOX_COMP_UUID = fixtureUuid(0, 1);
export const SANDBOX_BOARD = {
  boardType: 'tension',
  layoutId: 10,
  sizeId: 6,
  setIds: [12, 13],
} as const;

/** Real Tension Board 2 Mirror 12×12 holds (layout 10, sets 12 + 13), lit as plausible climbs. */
const TB2_CLIMB_FRAMES = [
  'p438r1p560r1p599r2p562r2p698r2p739r2p432r2p746r2p475r3p365r4p759r4p317r4',
  'p305r1p320r1p713r2p721r2p722r2p322r2p577r2p553r2p443r3p702r4p318r4p628r4',
  'p319r1p612r1p653r2p644r2p641r2p621r2p315r2p452r2p443r3p580r4p409r4p386r4',
  'p468r1p736r1p448r2p500r2p709r2p481r2p503r2p786r3p567r4p485r4p701r4',
  'p461r1p574r1p330r2p576r2p463r2p507r2p519r3p485r4p318r4p689r4',
  'p320r1p638r1p585r2p698r2p432r2p572r2p451r2p686r3p598r4p367r4p365r4',
  'p305r1p446r1p697r2p480r2p489r2p686r2p443r2p453r2p731r3p436r4p567r4p317r4',
  'p682r1p512r1p742r2p495r2p473r2p518r2p785r3p497r4p304r4p520r4',
  'p629r1p352r1p584r2p685r2p593r2p693r2p433r2p443r3p455r4p410r4p627r4',
  'p703r1p583r1p714r2p480r2p536r2p792r2p747r2p509r3p611r4p727r4p712r4',
  'p328r1p380r1p344r2p585r2p632r2p378r2p597r3p392r4p365r4p579r4',
  'p703r1p705r1p600r2p339r2p642r2p389r2p401r3p598r4p336r4p720r4',
] as const;

const CLIMB_NAMES = [
  'Warm Up Jug',
  'First Pinch',
  'Slab Dance',
  'Pocket Rocket',
  'Crimp Theory',
  'Heel Hook Hero',
  'Sloper Season',
  'Last Light',
  'Gaston Galore',
  'Dyno Kid',
];

/** Grade labels as Aurora stores them (`boulder_name`), by V-grade. */
const AURORA_GRADE_LABELS: Record<number, string> = {
  1: '5a/V1',
  2: '5c/V2',
  3: '6a/V3',
  4: '6b/V4',
  5: '6c/V5',
  6: '7a/V6',
  7: '7a+/V7',
  8: '7b/V8',
  9: '7c/V9',
  10: '7c+/V10',
};

function auroraGradeLabel(vGrade: number): string {
  return AURORA_GRADE_LABELS[vGrade] ?? `V${vGrade}`;
}

/** A free climb lit on the open board, for the doors and break screens. */
export const SANDBOX_OPEN_BOARD_CLIMB = {
  name: 'Warm Up Jug',
  grade: auroraGradeLabel(3),
  angle: 35,
  frames: TB2_CLIMB_FRAMES[10],
  mirrored: false,
};

/** The normal kiosk content beside the lead-up card: the comp board's own slot. */
export const SANDBOX_NORMAL_CONTENT_CLIMB = {
  boardName: 'Tension Board 2',
  name: 'Pinch Me',
  grade: auroraGradeLabel(4),
  angle: 40,
  frames: TB2_CLIMB_FRAMES[11],
};

function ladder(categoryIndex: number, firstGrade: number, count: number): FixtureRung[] {
  return Array.from({ length: count }, (_, index) => ({
    uuid: fixtureUuid(3, categoryIndex * 100 + index + 1),
    gradeLabel: auroraGradeLabel(firstGrade + index),
    climbName: CLIMB_NAMES[(index + categoryIndex * 3) % CLIMB_NAMES.length],
    frames: TB2_CLIMB_FRAMES[(index + categoryIndex * 4) % TB2_CLIMB_FRAMES.length],
    mirrored: index === 6,
  }));
}

function roster(
  categoryIndex: number,
  divisions: { women: string; open: string },
  women: (string | null)[],
  open: (string | null)[],
  noShows: string[] = [],
): FixtureEntrant[] {
  const named = [
    ...women.map((screenName) => ({ screenName, divisionUuid: divisions.women, status: 'checked_in' as const })),
    ...open.map((screenName) => ({ screenName, divisionUuid: divisions.open, status: 'checked_in' as const })),
    ...noShows.map((screenName) => ({ screenName, divisionUuid: divisions.open, status: 'no_show' as const })),
  ];
  return named.map((entrant, index) => ({ ...entrant, uuid: fixtureUuid(4, categoryIndex * 100 + index + 1) }));
}

function category(
  categoryIndex: number,
  name: string,
  angle: number,
  firstGrade: number,
  plannedStartAt: string,
  women: (string | null)[],
  open: (string | null)[],
  noShows: string[] = [],
): FixtureCategory {
  const divisions = {
    women: fixtureUuid(2, categoryIndex * 10 + 1),
    open: fixtureUuid(2, categoryIndex * 10 + 2),
  };
  return {
    uuid: fixtureUuid(1, categoryIndex + 1),
    name,
    angle,
    lives: 3,
    position: categoryIndex + 1,
    plannedStartAt,
    divisions: [
      { uuid: divisions.women, name: 'Women', startRungPosition: 1 },
      { uuid: divisions.open, name: 'Open', startRungPosition: 3 },
    ],
    rungs: ladder(categoryIndex, firstGrade, 8),
    entrants: roster(categoryIndex, divisions, women, open, noShows),
  };
}

/** Open C: 15 climbers plus one no-show. Running order 7 kept their name off screens. */
export const OPEN_C = category(
  0,
  'Open C',
  35,
  1,
  compDayTime(15),
  ['Mia R.', 'Ana P.', 'Jo W.', 'Bea N.', 'Tia M.', 'Una Castellanos'],
  [null, 'Sam K.', 'Leo T.', 'Raf D.', 'Ned O.', 'Kai P.', 'Ola F.', 'Alexandra Petrov', 'Gus H.'],
  ['Pat Q.'],
);

export const OPEN_B = category(
  1,
  'Open B',
  40,
  2,
  compDayTime(16),
  ['Zoe K.', 'Elle R.', 'Nia T.', 'Ruth A.', 'Lou B.'],
  ['Max W.', 'Joel P.', 'Ravi M.', 'Dan E.', 'Ike C.', 'Theo V.', 'Remy S.'],
);

export const OPEN_A = category(
  2,
  'Open A',
  50,
  3,
  compDayTime(19),
  ['Lena H.', 'Cass V.', 'Pia G.', 'Fern O.'],
  ['Tom B.', 'Arlo J.', 'Finn S.', 'Hugo L.', 'Ezra N.', 'Moss D.'],
);

/** Entrant uuid by screen name (or `#7` for the climber with no name on screen). */
export function entrantUuid(fixtureCategory: FixtureCategory, nameOrNumber: string): string {
  const found = fixtureCategory.entrants.find((entrant, index) =>
    nameOrNumber.startsWith('#') ? index + 1 === Number(nameOrNumber.slice(1)) : entrant.screenName === nameOrNumber,
  );
  if (!found) {
    throw new Error(`No fixture entrant ${nameOrNumber} in ${fixtureCategory.name}`);
  }
  return found.uuid;
}
