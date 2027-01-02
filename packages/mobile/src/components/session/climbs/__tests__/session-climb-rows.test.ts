import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import type { SessionWorkoutView, WorkoutClimbView } from '../../workout/types';
import { STORY_WORKOUT, storyDetailTicks } from '../../workout/workout-story-fixtures';
import { sessionClimbRows, type SessionClimbsRow } from '../session-climb-rows';

function describeRow(row: SessionClimbsRow): string {
  if (row.type === 'heading') {
    return row.heading.kind === 'block' ? `block ${row.heading.stage.id}` : row.heading.kind;
  }
  const place = row.set ? `set ${row.set.number} ` : '';
  return row.type === 'planned'
    ? `planned ${place}${row.climb.name}`
    : `climb ${place}${row.entry.ticks
        .map(({ uuid }) => uuid)
        .sort()
        .join('+')}`;
}
const rowsOf = (ticks: readonly SessionDetailTick[], workout: SessionWorkoutView | null) =>
  sessionClimbRows(ticks, workout, false).rows.map(describeRow);

const withClimbs = (
  workout: SessionWorkoutView,
  change: (climb: WorkoutClimbView) => Partial<WorkoutClimbView>,
): SessionWorkoutView => ({
  ...workout,
  stages: workout.stages.map((stage) => ({
    ...stage,
    climbs: stage.climbs.map((climb) => ({ ...climb, ...change(climb) })),
  })),
});

/** What stands under one block. */
function under(rows: string[], stageId: string): string[] {
  const start = rows.indexOf(`block ${stageId}`);
  const end = rows.findIndex((row, index) => index > start && !/^(climb|planned) /.test(row));
  return rows.slice(start + 1, end === -1 ? undefined : end);
}

const byCrewmate = (tick: SessionDetailTick) => ({ ...tick, uuid: 't-crew', userId: 'someone-else' });
const fourReps = (item: string) => [0, 1, 2, 3].map((rep) => `t-${item}-${rep}`).join('+');
const GROUPED = [
  'block stage-warm-up',
  'climb t-q-w1-0',
  'climb t-q-w2-0',
  'climb t-q-w3-0',
  'climb t-q-w4-0',
  'block stage-4x4',
  `climb set 1 ${fourReps('q-m1')}`,
  `climb set 2 ${fourReps('q-m2')}`,
  `climb set 3 ${fourReps('q-m3')}`,
  `climb set 4 ${fourReps('q-m4')}`,
  'block stage-cool-down',
  'climb t-q-c1-0',
  'climb t-q-c2-0',
  'planned Jug Haul',
  'offPlan',
  'climb t-off-plan',
];

describe('the climbs of a workout', () => {
  it('stand under its blocks, one row per set of a 4x4, and the rest off plan', () => {
    // Newest first, as the server lists them: it must not matter.
    expect(rowsOf(storyDetailTicks().reverse(), STORY_WORKOUT)).toEqual(GROUPED);
  });

  it('hand over one log per row, in the order listed', () => {
    const { orderedTicks } = sessionClimbRows(storyDetailTicks(), STORY_WORKOUT, false);
    expect(orderedTicks.map(({ climbName }) => climbName)).toEqual([
      'Jug Haul',
      'Easy Tiger',
      'Pinch Me',
      'Slopey Joe',
      'Crimp Lord',
      'Undercling City',
      'The Pocket',
      'Heel Yeah',
      'Slopey Joe',
      'Easy Tiger',
      'Bonus Round',
    ]);
  });

  it('go by the uuids of the logs, wherever the climb would put them', () => {
    // Say the warm-up's Slopey Joe flash was really the cool-down's.
    const moved: Record<string, string[]> = { 'q-w4': [], 'q-c1': ['t-q-w4-0', 't-q-c1-0'] };
    const workout = withClimbs(STORY_WORKOUT, ({ queueItemUuid, tickUuids }) => ({
      tickUuids: moved[queueItemUuid] ?? tickUuids,
    }));
    const rows = rowsOf(storyDetailTicks(), workout);
    expect(under(rows, 'stage-cool-down')[0]).toBe('climb t-q-c1-0+t-q-w4-0');
    // The warm-up's Slopey Joe keeps its row, which says what its block counted.
    expect(under(rows, 'stage-warm-up').at(-1)).toBe('planned Slopey Joe');
  });

  it("leave a crewmate's logs to the crew, also on a climb of the plan", () => {
    const ticks = storyDetailTicks();
    const rows = rowsOf([...ticks, byCrewmate(ticks[0])], STORY_WORKOUT);
    expect(under(rows, 'stage-warm-up')).toEqual(GROUPED.slice(1, 5));
    expect(rows.slice(-2)).toEqual(['crew', 'climb t-crew']);
  });

  it('keep a row where the viewer cannot see the log', () => {
    const ticks = storyDetailTicks().filter(({ uuid }) => uuid !== 't-q-w3-0');
    expect(under(rowsOf(ticks, STORY_WORKOUT), 'stage-warm-up')[2]).toBe('planned Pinch Me');
  });

  it('have a key of their own in every block, and only the first heading is the first', () => {
    const { rows } = sessionClimbRows(storyDetailTicks(), STORY_WORKOUT, false);
    expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
    expect(rows.flatMap((row) => (row.type === 'heading' ? row.isFirst : []))).toEqual([true, false, false, false]);
  });
});

describe('on an older server, which does not say which log is of which block', () => {
  const older = {
    ...withClimbs(STORY_WORKOUT, () => ({ tickUuids: undefined })),
    offPlanTickUuids: undefined,
  };

  it('a climb that is in two blocks fills them in turn', () => {
    expect(rowsOf(storyDetailTicks().reverse(), older)).toEqual(GROUPED);
  });

  it('a block that counted nothing for it leaves it to the next', () => {
    const workout = withClimbs(older, ({ queueItemUuid, reps, skipped }) =>
      queueItemUuid === 'q-w4' ? { reps: [], skipped: true } : { reps, skipped },
    );
    const rows = rowsOf(
      storyDetailTicks().filter(({ uuid }) => uuid !== 't-q-w4-0'),
      workout,
    );
    expect(under(rows, 'stage-warm-up').at(-1)).toBe('planned Slopey Joe');
    expect(under(rows, 'stage-cool-down')[0]).toBe('climb t-q-c1-0');
  });

  it("a crewmate's log never counts for the plan", () => {
    const ticks = storyDetailTicks();
    expect(rowsOf([...ticks, byCrewmate(ticks[0])], older).slice(-2)).toEqual(['crew', 'climb t-crew']);
  });
});

it('knows a climb that is on the page at another angle or mirrored as well, across its blocks', () => {
  const [first, second] = storyDetailTicks();
  const variantsOf = (ticks: SessionDetailTick[]) =>
    sessionClimbRows(ticks, null, false).rows.flatMap((row) =>
      row.type === 'climb' && row.isVariant ? row.entry.lead.tick.uuid : [],
    );
  expect(variantsOf([first, { ...first, uuid: 'again' }, second])).toEqual([]);
  expect(variantsOf([first, { ...first, uuid: 'steeper', angle: first.angle + 5 }, second])).toEqual([
    first.uuid,
    'steeper',
  ]);
  expect(variantsOf([first, { ...first, uuid: 'mirrored', isMirror: !first.isMirror }])).toHaveLength(2);
});

it('goes by the Boardsesh grade of a climb that nobody graded, once that is on', () => {
  const [first, second] = storyDetailTicks().map((tick) => ({ ...tick, difficulty: 20 }));
  const ungraded = { ...second, difficulty: null, difficultyName: null, boardseshDifficulty: 28 };
  const orderWith = (boardseshActive: boolean) =>
    sessionClimbRows([first, ungraded], null, boardseshActive).orderedTicks.map(({ uuid }) => uuid);
  expect(orderWith(true)).toEqual([second.uuid, first.uuid]);
  expect(orderWith(false)).toEqual([first.uuid, second.uuid]);
});

it('is one list without a workout, with a row for a climb that two were on', () => {
  const [first, second] = storyDetailTicks();
  expect(rowsOf([byCrewmate(first), second, first], null)).toEqual(['climb t-q-w2-0', 'climb t-crew+t-q-w1-0']);
});
