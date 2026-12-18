import { describe, expect, it } from 'vitest';
import { buildLogbookListRows, describeLogbookDay, statusSegmentFor } from '@boardsesh/logbook';
import { getBoardRenderData } from '../../../lib/board-details';
import { buildCppLogbook, CPP_LOGBOOK_NOW } from '../cpp-logbook';
import { CPP_STORY_SCENES, CPP_STORY_TARGETS, type CppStoryTarget } from '../cpp-scenes';
import { cppWorkoutView, createCppStoryPresentation } from '../cpp-presentation';
import { buildStoryAscents } from '../ascents';
import { STORY_BOARDS } from '../boards';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { HOLD_STATE_MAP } from '@boardsesh/board-constants/hold-states';
import { buildStoryWorkout } from '../workout';
import { STORY_CLIMBS } from '../climbs';

describe('CPP scene board identity', () => {
  it.each([
    [402, 'compact'],
    [440, 'volume'],
    [1210, 'volume'],
    [1376, 'volume'],
  ] as const)('shows the %spt workout without Start obscuring the grade', (width, view) => {
    expect(cppWorkoutView(width)).toBe(view);
  });

  it.each(Object.keys(CPP_STORY_TARGETS) as CppStoryTarget[])(
    '%s keeps its primary geometry in every scene',
    (target) => {
      const primary = STORY_BOARDS[CPP_STORY_TARGETS[target].boardId];
      const samples = target === 'kilter' ? [...primary.climbs, ...STORY_CLIMBS] : primary.climbs;
      for (const scene of CPP_STORY_SCENES[target]) {
        const presentation = createCppStoryPresentation(target, scene);
        expect(presentation.board).toBe(primary.board);
        expect(presentation.spray).toBe(primary.spray);
        expect(presentation.climbs.length).toBeGreaterThan(0);
        for (const climb of presentation.climbs) {
          expect(samples).toContain(climb);
        }
        for (const ascent of buildStoryAscents(presentation)) {
          expect(ascent.boardType).toBe(primary.board.boardName);
          expect(ascent.renderBoard).toEqual({
            layoutId: primary.board.layoutId,
            sizeId: primary.board.sizeId,
            setIds: primary.board.setIds.split(',').map(Number),
          });
        }
      }
    },
  );
  it('keeps the current Kilter climb and two distinct 12×12 problems in every CPP scene', () => {
    const primary = STORY_BOARDS['kilter-original-12x12'];
    const { board } = primary;
    const geometry = getBoardRenderData({ ...board, setIds: board.setIds.split(',').map(Number) });
    const holds = new Set(geometry?.holdsData.map((hold) => hold.id));
    expect(primary.climbs).toHaveLength(1);
    for (const scene of CPP_STORY_SCENES.kilter) {
      const { climbs } = createCppStoryPresentation('kilter', scene);
      expect(climbs[0]).toBe(primary.climbs[0]);
      expect(climbs.map((climb) => climb.uuid)).toEqual([
        primary.climbs[0].uuid,
        '087E758319804A8181F6E540139D8829',
        '9E55C65719C2453F94508D7F7567E403',
      ]);
      for (const climb of climbs) {
        expect(climb).toMatchObject({ boardType: 'kilter', layoutId: board.layoutId, angle: board.angle });
        const markers = [...climb.frames.matchAll(/p(\d+)r(\d+)/g)];
        expect(markers.length).toBeGreaterThan(0);
        for (const [, placement, role] of markers) {
          expect(holds.has(Number(placement)), climb.name).toBe(true);
          expect(HOLD_STATE_MAP.kilter[Number(role)], climb.name).toBeDefined();
        }
      }
    }
  });
  it('shows MoonBoard attempts without silently applying that state to other targets', () => {
    expect(
      buildStoryAscents(createCppStoryPresentation('moonboard', 'logbook')).every(
        (ascent) => ascent.status === 'attempt',
      ),
    ).toBe(true);
    for (const target of ['kilter', 'tension', 'spray'] as const) {
      expect(createCppStoryPresentation(target, 'logbook').attemptsOnly).toBe(false);
    }
  });
  it.each(Object.keys(CPP_STORY_TARGETS) as CppStoryTarget[])(
    '%s Logbook matches its board, filters, dates and hardest send',
    (target) => {
      const fixture = createCppStoryPresentation(target, 'logbook');
      const { scope, ascents } = buildCppLogbook(fixture);
      expect(scope.boardType).toBe(fixture.board.boardName);
      expect(statusSegmentFor(scope)).toBe(target === 'moonboard' ? 'attempts' : 'all');
      const rows = buildLogbookListRows(ascents, { hasMore: false });
      const days = rows.filter((row) => row.type === 'divider');
      expect(days.map((day) => describeLogbookDay(day.dayStartMs, CPP_LOGBOOK_NOW).kind)).toEqual([
        'today',
        'yesterday',
      ]);
      expect(days.map((day) => day.stats?.climbCount)).toEqual([3, 2]);
      expect(days.map((day) => day.stats?.sendCount)).toEqual([target === 'moonboard' ? 0 : 2, 0]);
      const hardest = ascents
        .filter((tick) => tick.status !== 'attempt')
        .sort((a, b) => b.difficulty! - a.difficulty!)[0];
      expect(days[0].stats?.topDifficultyName).toBe(hardest?.difficultyName ?? null);
      expect(days[1].stats?.topDifficultyName).toBeNull();
      const { board } = fixture;
      const geometry = fixture.spray
        ? null
        : getBoardRenderData({ ...board, setIds: board.setIds.split(',').map(Number) });
      const holds = new Set((fixture.spray?.holds ?? geometry?.holdsData ?? []).map((hold) => hold.id));
      for (const [index, tick] of ascents.entries()) {
        expect(tick.comment).toBe('');
        expect(tick.difficulty).not.toBeNull();
        expect(tick.boardType).toBe(board.boardName);
        expect(tick.layoutId).toBe(board.layoutId);
        expect(tick.wall).toBe(fixture.label);
        expect(index === 0 || tick.climbedAt < ascents[index - 1].climbedAt).toBe(true);
        for (const marker of tick.frames?.matchAll(/p(\d+)r/g) ?? []) {
          expect(holds.has(Number(marker[1])), tick.climbName).toBe(true);
        }
      }
    },
  );
  it.each(Object.keys(CPP_STORY_TARGETS) as CppStoryTarget[])(
    '%s workout grade and count agree with every preview row',
    (target) => {
      const presentation = createCppStoryPresentation(target, 'workout');
      const workout = buildStoryWorkout(presentation);
      const selectedGrade = getBoulderGradesForBoard(presentation.board.boardName).find(
        (grade) => grade.difficulty_id === workout.targetGrade,
      );
      expect(workout.requestedCount).toBe(workout.climbs.length);
      expect(workout.requestedCount).toBeGreaterThan(0);
      for (const climb of workout.climbs) {
        expect(climb.difficulty?.toLowerCase()).toBe(selectedGrade?.difficulty_name.toLowerCase());
      }
    },
  );
  it('filters the MoonBoard search sample to the selected grade range, leaving its queue intact', () => {
    const search = createCppStoryPresentation('moonboard', 'search');
    const grades = getBoulderGradesForBoard('moonboard');
    expect(grades.find((grade) => grade.difficulty_id === search.gradeRange?.minGrade)?.v_grade).toBe('V4');
    expect(grades.find((grade) => grade.difficulty_id === search.gradeRange?.maxGrade)?.v_grade).toBe('V7');
    for (const climb of search.climbs) {
      const grade = Number(/V(\d+)/.exec(climb.difficulty ?? '')?.[1]);
      expect(grade).toBeGreaterThanOrEqual(4);
      expect(grade).toBeLessThanOrEqual(7);
    }
    const queue = createCppStoryPresentation('moonboard', 'queue');
    expect(queue.gradeRange).toBeUndefined();
    expect(queue.climbs).toBe(STORY_BOARDS['moonboard-2024'].climbs);
  });
});
