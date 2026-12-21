// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuickTickForm, type QuickTickFormInput } from '../use-quick-tick-form';
import { runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase } from '@boardsesh/offline-sync/testing';
import { getClimbLocal } from '../../../db/queries/get-climb-local';
import { getGradeLabel } from '../../../lib/grade-label';

const { decisions, save, detailAtAngle } = vi.hoisted(() => ({
  detailAtAngle: vi.fn(),
  decisions: new Map<number, { quality: number | null; difficulty: number | null }>(),
  save: vi.fn(),
}));
vi.mock('../../../hooks/use-climb-opinion', () => ({
  useClimbOpinion: ({ angle }: { angle: number }) => decisions.get(angle) ?? null,
}));
vi.mock('@boardsesh/board-react', () => ({ useEffectiveClimbStats: (...args: unknown[]) => args[4] }));
vi.mock('../use-tick-saver', () => ({
  useTickSaver: ({ boardName }: QuickTickFormInput) => ({ save, tickBoardName: boardName }),
  useHasPriorTickHistory: () => true,
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useGrades: () => ({ data: [{ difficultyId: 20, name: getGradeLabel(20) }] }),
  useClimb: (variables: unknown) => ({ data: detailAtAngle(variables) }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const props: QuickTickFormInput = {
  climbUuid: 'problem',
  boardName: 'kilter',
  angle: 40,
  isMirror: false,
  isBenchmark: false,
  baseAscensionistCount: 1,
  onDismiss: vi.fn(),
};

function openForm() {
  return renderHook((input: QuickTickFormInput) => useQuickTickForm(input), { initialProps: props });
}

describe('Quick Tick personal opinions', () => {
  beforeEach(() => {
    save.mockClear();
    detailAtAngle.mockReset();
    decisions.clear();
    decisions.set(40, { quality: 3, difficulty: 18 });
    decisions.set(45, { quality: 5, difficulty: 25 });
  });

  it.each([
    { difficulty: 20, senders: 0, blocked: false },
    { difficulty: null, senders: 1, blocked: false },
    { difficulty: null, senders: 0, blocked: true },
  ])(
    'checks downloaded spray stats at the selected angle ($difficulty, $senders senders)',
    async ({ difficulty, senders, blocked }) => {
      const db = createTestDatabase();
      const request = {
        boardName: 'spray',
        layoutId: 7,
        sizeId: 7,
        setIds: '1',
        climbUuid: props.climbUuid,
        angle: 45,
      };
      try {
        await runMigrations(db);
        await stampLocalUserId(db, 'owner');
        await db.runAsync(
          "INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed, is_draft) VALUES (?, 'spray', 7, 'Project', 1, 0)",
          [props.climbUuid],
        );
        await db.runAsync(
          "INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count) VALUES ('spray', ?, 40, 22, 1), ('spray', ?, 45, ?, ?)",
          [props.climbUuid, props.climbUuid, difficulty, senders],
        );
        detailAtAngle.mockReturnValue(await getClimbLocal(db, { ...request, viewerId: 'owner' }));
      } finally {
        db.close();
      }
      decisions.clear();
      const { result } = renderHook(() =>
        useQuickTickForm({ ...props, boardName: 'spray', layoutId: 7, consensusGradeName: 'V6' }),
      );
      expect(result.current.firstAscent).toBe(false);
      act(() => result.current.onAngleSelect(45));
      expect(detailAtAngle).toHaveBeenLastCalledWith(request);
      expect(result.current.saveBlockedByGrade).toBe(blocked);
      expect(result.current.consensusDifficultyId).toBe(difficulty ?? undefined);
      act(() => result.current.onSave());
      expect(save).toHaveBeenCalledTimes(blocked ? 0 : 1);
    },
  );

  it('loads each angle independently without submitting a prefill as a vote', () => {
    const { result } = openForm();
    expect(result.current.tickState).toMatchObject({ quality: 3, difficulty: 18 });
    act(() => {
      result.current.onTriesSelect(4);
      result.current.onCommentChange('left foot');
      result.current.onAngleSelect(45);
    });
    expect(result.current.tickState).toEqual({ quality: 5, difficulty: 25, attemptCount: 4 });
    act(() => result.current.onAttempt());
    expect(save.mock.calls[0][0]).toMatchObject({
      angle: 45,
      comment: 'left foot',
      quality: 5,
      difficulty: 25,
      priorOpinion: decisions.get(45),
      qualityEdited: false,
      difficultyEdited: false,
    });
    act(() => result.current.onAngleSelect(30));
    expect(result.current.tickState).toEqual({ quality: null, difficulty: undefined, attemptCount: 4 });
  });

  it('protects a cleared star vote while still replacing the grade after a late response', () => {
    decisions.delete(45);
    const { result, rerender } = openForm();
    act(() => {
      result.current.onQualitySelect(null);
      result.current.onAngleSelect(45);
    });
    decisions.set(45, { quality: 4, difficulty: 21 });
    rerender(props);
    expect(result.current.tickState).toMatchObject({ quality: null, difficulty: 21 });
    act(() => result.current.onSave());
    expect(save.mock.calls[0][0]).toMatchObject({
      quality: null,
      qualityEdited: true,
      difficulty: 21,
      difficultyEdited: false,
    });
  });

  it('holds a grade edit across reopening, refreshes stars and resets after a save', () => {
    const { result, rerender } = openForm();
    act(() => {
      result.current.onGradeSelect(20);
      result.current.onAngleSelect(45);
    });
    rerender({ ...props, visible: false });
    rerender({ ...props, visible: true });
    expect(result.current.tickState).toMatchObject({ quality: 5, difficulty: 20 });
    act(() => result.current.onSave());
    expect(save.mock.calls[0][0]).toMatchObject({ qualityEdited: false, difficultyEdited: true });
    act(() => {
      save.mock.calls[0][1].onSaved();
    });
    expect(result.current.tickState).toMatchObject({ quality: 3, difficulty: 18 });
  });

  it('withdraws an explicitly cleared grade and resets edits when switching climb', () => {
    const { result, rerender } = openForm();
    act(() => {
      result.current.onGradeSelect(undefined);
      result.current.onQualitySelect(1);
      result.current.onAngleSelect(45);
    });
    act(() => result.current.onSave());
    expect(save.mock.calls[0][0]).toMatchObject({
      quality: 1,
      qualityEdited: true,
      difficulty: null,
      difficultyEdited: true,
    });
    rerender({ ...props, climbUuid: 'another' });
    expect(result.current.tickState).toMatchObject({ quality: 3, difficulty: 18 });
  });
});
