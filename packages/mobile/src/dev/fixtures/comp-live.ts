import type {
  BoardUpcomingComp,
  Comp,
  CompLiveCategory,
  CompLiveSnapshot,
  MyCompEntry,
} from '@boardsesh/graphql/operations';
import {
  STORY_COMP_CATEGORY,
  STORY_COMP_ENTRANTS,
  STORY_COMP_GYM_UUID,
  STORY_COMP_SETUP,
  STORY_COMP_STARTS_AT,
} from './comps';

// What a climber or spectator sees of the story comp (epic #8916, slice 7):
// the public comp and the public live snapshot at the moments the stories
// show. Lucía did not agree to show her name, so the public shape sends null.

export const STORY_SERVER_NOW = '2027-01-16T19:05:00.000Z';
export const STORY_SERVER_NOW_MS = Date.parse(STORY_SERVER_NOW);
/**
 * The zone the comp stories show times in (`CompTimeZoneContext`), so a shot
 * reads "Sat 6 PM" for the 18:00 UTC start on every machine and in CI.
 */
export const STORY_COMP_TIME_ZONE = 'UTC';

type CategoryStatus = Comp['categories'][number]['status'];

function publicComp(status: Comp['status'], categoryStatus: CategoryStatus, revealed: number): Comp {
  return {
    uuid: STORY_COMP_SETUP.uuid,
    gymUuid: STORY_COMP_GYM_UUID,
    boardUuid: STORY_COMP_SETUP.boardUuid,
    boardName: STORY_COMP_SETUP.boardName,
    name: STORY_COMP_SETUP.name,
    description: null,
    registrationUrl: STORY_COMP_SETUP.registrationUrl,
    startsAt: STORY_COMP_SETUP.startsAt,
    status,
    categories: [
      {
        uuid: STORY_COMP_CATEGORY.uuid,
        name: STORY_COMP_CATEGORY.name,
        angle: STORY_COMP_CATEGORY.angle,
        lives: STORY_COMP_CATEGORY.lives,
        format: 'ladder_knockout',
        status: categoryStatus,
        position: 1,
        plannedStartAt: STORY_COMP_CATEGORY.plannedStartAt,
        divisions: STORY_COMP_CATEGORY.divisions,
        revealedRungs: STORY_COMP_CATEGORY.rungs
          .filter((rung) => !rung.spareOfRungUuid && rung.position <= revealed)
          .map((rung) => ({
            uuid: rung.uuid,
            position: rung.position,
            climbUuid: rung.climbUuid,
            mirrored: rung.mirrored,
            gradeLabel: rung.gradeLabel,
            climbName: rung.climbName,
            frames: rung.frames,
            state: rung.position === revealed && categoryStatus !== 'finished' ? 'live' : 'done',
          })),
        entrants: STORY_COMP_ENTRANTS.map((entrant) => ({
          uuid: entrant.uuid,
          divisionUuid: entrant.divisionUuid,
          runningOrder: entrant.runningOrder,
          status: entrant.status,
          screenName: entrant.nameConsent ? entrant.screenName : null,
        })),
      },
    ],
  };
}

type EntrantState = [status: CompLiveCategory['entrants'][number]['status'], livesLeft: number, topped: number | null];

function liveCategory(
  status: CategoryStatus,
  rungPosition: number,
  states: EntrantState[],
  upNow: string | null,
  upNext: string[],
): CompLiveCategory {
  const entrants = states.map(([entrantStatus, livesLeft, topped], index) => ({
    entrantUuid: `story-entrant-${index + 1}`,
    status: entrantStatus,
    livesLeft,
    outRungUuid: null,
    outReason: entrantStatus === 'out' ? ('lives' as const) : null,
    goesOnLiveRung: STORY_COMP_CATEGORY.lives - livesLeft,
    highestToppedPosition: topped,
  }));
  const ranked = (divisionUuid: string) =>
    entrants
      .filter((_entrant, index) => STORY_COMP_ENTRANTS[index].divisionUuid === divisionUuid)
      .sort((a, b) => (b.highestToppedPosition ?? 0) - (a.highestToppedPosition ?? 0))
      .map((entrant, index) => ({
        entrantUuid: entrant.entrantUuid,
        place: entrant.status === 'no_show' ? null : index + 1,
        sharedPlace: false,
        status: entrant.status,
        highestToppedPosition: entrant.highestToppedPosition,
        goesOnToppedRungs: 1,
      }));
  return {
    categoryUuid: STORY_COMP_CATEGORY.uuid,
    status,
    revision: 12,
    lastSeq: 40,
    liveRung:
      status === 'finished'
        ? null
        : {
            rungUuid: `story-rung-${rungPosition}`,
            position: rungPosition,
            inCount: states.filter(([entrantStatus]) => entrantStatus === 'in').length,
            throughCount: states.filter(([entrantStatus]) => entrantStatus === 'through').length,
            complete: false,
            hasNextRung: rungPosition < 4,
          },
    upNow,
    upNext,
    entrants,
    standings: STORY_COMP_CATEGORY.divisions.map((division) => ({
      divisionUuid: division.uuid,
      rows: ranked(division.uuid),
    })),
    hostPrompt: null,
    lastUndoableEventId: null,
    estimatedStartAt: STORY_COMP_STARTS_AT,
  };
}

function snapshot(
  phase: CompLiveSnapshot['phase'],
  comp: Comp,
  category: CompLiveCategory,
  lastCall: CompLiveSnapshot['lastCall'] = null,
): CompLiveSnapshot {
  return {
    comp,
    phase,
    liveCategoryUuid: phase === 'live' || phase === 'break' ? category.categoryUuid : null,
    revision: 20,
    lastSeq: 40,
    serverTime: STORY_SERVER_NOW,
    categories: [category],
    lastCall,
  };
}

/** Climb 3 is live: Sam on the mat with two lives, Ana next, Tom a no-show. */
export const STORY_COMP_LIVE: CompLiveSnapshot = snapshot(
  'live',
  publicComp('live', 'live', 3),
  liveCategory(
    'live',
    3,
    [
      ['in', 2, 2],
      ['in', 3, 2],
      ['through', 3, 3],
      ['no_show', 3, null],
      ['in', 1, 2],
    ],
    'story-entrant-1',
    ['story-entrant-2', 'story-entrant-5'],
  ),
  { kind: 'life_lost', entrantUuid: 'story-entrant-1', rungUuid: 'story-rung-3', at: '2027-01-16T19:04:57.000Z' },
);

/** Ana is on her last life on climb 3. */
export const STORY_COMP_LAST_LIFE: CompLiveSnapshot = snapshot(
  'live',
  publicComp('live', 'live', 3),
  liveCategory(
    'live',
    3,
    [
      ['through', 2, 3],
      ['out', 0, 2],
      ['through', 3, 3],
      ['no_show', 3, null],
      ['in', 1, 2],
    ],
    'story-entrant-5',
    [],
  ),
);

/** The category is paused on climb 3. */
export const STORY_COMP_BREAK: CompLiveSnapshot = {
  ...STORY_COMP_LIVE,
  phase: 'break',
  comp: publicComp('live', 'paused', 3),
  categories: [{ ...STORY_COMP_LIVE.categories[0], status: 'paused' }],
  lastCall: null,
};

/** Over: Open and Youth each have a podium. */
export const STORY_COMP_FINISHED: CompLiveSnapshot = snapshot(
  'finished',
  publicComp('finished', 'finished', 4),
  liveCategory(
    'finished',
    4,
    [
      ['out', 0, 4],
      ['out', 0, 3],
      ['out', 0, 3],
      ['no_show', 3, null],
      ['out', 0, 2],
    ],
    null,
    [],
  ),
);

/** Before the first category: the roster, no live state yet. */
export const STORY_COMP_UPCOMING: CompLiveSnapshot = {
  ...snapshot('upcoming', publicComp('scheduled', 'ready', 0), liveCategory('ready', 1, [], null, [])),
  categories: [],
};

export const STORY_MY_ENTRY: MyCompEntry = {
  compUuid: STORY_COMP_SETUP.uuid,
  categoryUuid: STORY_COMP_CATEGORY.uuid,
  entrantUuid: 'story-entrant-5',
  divisionUuid: 'story-division-open',
  screenName: 'Ana Petrović',
  nameConsent: true,
  runningOrder: 5,
  status: 'checked_in',
};

/** Winter ladder on its board, or another comp there when `name` says so. */
export function storyUpcomingComp(
  startsAt: string,
  status: BoardUpcomingComp['status'] = 'scheduled',
  name: string = STORY_COMP_SETUP.name,
): BoardUpcomingComp {
  return {
    uuid:
      name === STORY_COMP_SETUP.name ? STORY_COMP_SETUP.uuid : `story-comp-${name.toLowerCase().replaceAll(' ', '-')}`,
    gymUuid: STORY_COMP_GYM_UUID,
    boardUuid: STORY_COMP_SETUP.boardUuid,
    name,
    startsAt,
    status,
    registrationUrl: STORY_COMP_SETUP.registrationUrl,
    categoryCount: 2,
  };
}
