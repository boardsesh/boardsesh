import type {
  CompSetup,
  CompSetupCategory,
  CompSetupEntrant,
  CompSetupRung,
  CompSummary,
} from '@boardsesh/graphql/operations/comps';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';

// Gym comp fixtures for the comp setup stories and tests. Climbs are the real
// Kilter Original frames from `climbs.ts`; names and times are made up.

export const STORY_COMP_UUID = 'story-comp-winter-ladder';
export const STORY_COMP_GYM_UUID = 'story-gym-klimmuur';

const STORY_CATEGORY_UUID = 'story-comp-category-open';

/** Winter ladder's start, Sat 16 Jan 2027 at 18:00 UTC: the comp, its first category and every story agree. */
export const STORY_COMP_STARTS_AT = '2027-01-16T18:00:00.000Z';

const GRADE_LABELS = ['V3', 'V4', 'V5', 'V6', 'V7'];

export const STORY_COMP_RUNGS: CompSetupRung[] = [
  ...STORY_CLIMBS.slice(0, 4).map((climb, index) => ({
    uuid: `story-rung-${index + 1}`,
    position: index + 1,
    climbUuid: climb.uuid,
    mirrored: index === 2,
    gradeLabel: GRADE_LABELS[index] ?? null,
    state: 'pending' as const,
    spareOfRungUuid: null,
    climbName: climb.name,
    frames: climb.frames,
  })),
  {
    uuid: 'story-rung-2-spare',
    position: 2,
    climbUuid: STORY_CLIMBS[4].uuid,
    mirrored: false,
    gradeLabel: 'V4',
    state: 'pending',
    spareOfRungUuid: 'story-rung-2',
    climbName: STORY_CLIMBS[4].name,
    frames: STORY_CLIMBS[4].frames,
  },
];

const ENTRANT_NAMES: Array<[string, boolean, string]> = [
  ['Sam Okafor', true, 'checked_in'],
  ['Mia Jansen', true, 'registered'],
  ['Lucía Ortega', false, 'registered'],
  ['Tom de Vries', true, 'no_show'],
  ['Ana Petrović', true, 'checked_in'],
];

export const STORY_COMP_ENTRANTS: CompSetupEntrant[] = ENTRANT_NAMES.map(
  ([screenName, nameConsent, status], index) => ({
    uuid: `story-entrant-${index + 1}`,
    divisionUuid: index % 2 === 0 ? 'story-division-open' : 'story-division-youth',
    screenName,
    nameConsent,
    runningOrder: index + 1,
    status: status as CompSetupEntrant['status'],
    hasAccount: index === 4,
  }),
);

export const STORY_COMP_CATEGORY: CompSetupCategory = {
  uuid: STORY_CATEGORY_UUID,
  name: 'Open',
  angle: STORY_BOARD.angle,
  lives: 3,
  format: 'ladder_knockout',
  status: 'draft',
  position: 1,
  // The first category opens the comp.
  plannedStartAt: STORY_COMP_STARTS_AT,
  revision: 4,
  divisions: [
    { uuid: 'story-division-open', name: 'Open', startRungPosition: 1, position: 1 },
    { uuid: 'story-division-youth', name: 'Youth', startRungPosition: 2, position: 2 },
  ],
  rungs: STORY_COMP_RUNGS,
  entrants: STORY_COMP_ENTRANTS,
};

export const STORY_COMP_SETUP: CompSetup = {
  uuid: STORY_COMP_UUID,
  gymUuid: STORY_COMP_GYM_UUID,
  boardUuid: STORY_BOARD.uuid,
  boardName: STORY_BOARD.name,
  boardType: STORY_BOARD.boardType,
  name: 'Winter ladder',
  description: null,
  registrationUrl: 'https://example.com/winter-ladder',
  startsAt: STORY_COMP_STARTS_AT,
  status: 'draft',
  revision: 7,
  viewerRole: 'host',
  categories: [
    STORY_COMP_CATEGORY,
    {
      ...STORY_COMP_CATEGORY,
      uuid: 'story-comp-category-steep',
      name: 'Steep',
      angle: 50,
      position: 2,
      status: 'ready',
      rungs: [],
      entrants: [],
    },
  ],
  judges: [
    { userId: 'story-judge-1', displayName: 'Rosa Lindqvist', avatarUrl: null, addedAt: '2026-12-01T10:00:00.000Z' },
  ],
  createdAt: '2026-11-28T09:00:00.000Z',
  updatedAt: '2026-12-02T09:00:00.000Z',
};

export const STORY_GYM_COMPS: CompSummary[] = [
  {
    uuid: 'story-comp-live',
    boardUuid: STORY_BOARD.uuid,
    boardName: STORY_BOARD.name,
    name: 'Friday night ladder',
    startsAt: '2026-12-18T18:00:00.000Z',
    status: 'live',
    categoryCount: 2,
    viewerRole: null,
  },
  {
    uuid: STORY_COMP_UUID,
    boardUuid: STORY_BOARD.uuid,
    boardName: STORY_BOARD.name,
    name: 'Winter ladder',
    startsAt: STORY_COMP_STARTS_AT,
    status: 'scheduled',
    categoryCount: 2,
    viewerRole: 'host',
  },
  {
    uuid: 'story-comp-draft',
    boardUuid: STORY_BOARD.uuid,
    boardName: STORY_BOARD.name,
    name: 'Spring youth series',
    startsAt: null,
    status: 'draft',
    categoryCount: 0,
    viewerRole: 'host',
  },
];
