// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutRun } from '@boardsesh/playlist-generator';

const state = vi.hoisted(() => ({
  run: null as WorkoutRun | null,
  currentUuid: 'w1',
  board: { uuid: 'board', angle: 25, isAngleAdjustable: true } as {
    uuid: string;
    angle: number;
    isAngleAdjustable: boolean;
  },
}));
const prompt = vi.hoisted(() => ({ ask: vi.fn(), setBoardAngle: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, string | number>) =>
      options ? `${key}(${Object.values(options).join(',')})` : key,
  }),
}));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: 'session-1' }),
  useQueueData: () => ({
    queue: [{ uuid: 'w1' }, { uuid: 'l1' }],
    currentClimbQueueItem: { uuid: state.currentUuid },
  }),
}));
vi.mock('../../../lib/workout-run-store', () => ({
  useWorkoutRun: () => state.run,
  useWorkoutRunPendingStart: () => false,
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: state.board }) }));
vi.mock('../../../lib/boards/use-set-board-angle', () => ({ useSetBoardAngle: () => prompt.setBoardAngle }));
vi.mock('../../../lib/workout-angle-prompt', () => ({ askToSwitchWorkoutAngle: prompt.ask }));

import { WorkoutAngleSync } from '../WorkoutAngleSync';
import { resetWorkoutAngleOffersForTests } from '../../../lib/workout-angle-offer';

const RUN: WorkoutRun = {
  stages: [
    { id: 'warm', kind: 'warmUp', itemUuids: ['w1'] },
    { id: 'ladder', kind: 'ladder', itemUuids: ['l1'], angle: 40 },
  ],
};

beforeEach(() => {
  resetWorkoutAngleOffersForTests();
  prompt.ask.mockClear();
  prompt.setBoardAngle.mockClear();
  state.run = RUN;
  state.currentUuid = 'w1';
  state.board = { uuid: 'board', angle: 25, isAngleAdjustable: true };
});

describe('WorkoutAngleSync', () => {
  it('asks once the climb on the wall is in a stage at another angle, and switches on yes', () => {
    const screen = render(createElement(WorkoutAngleSync));
    expect(prompt.ask).not.toHaveBeenCalled();

    state.currentUuid = 'l1';
    screen.rerender(createElement(WorkoutAngleSync));
    expect(prompt.ask).toHaveBeenCalledTimes(1);
    const [copy, onSwitch] = prompt.ask.mock.calls[0] as [Record<string, string>, () => void];
    expect(copy.title).toBe('mobile.session.workoutAngleTitle(40)');
    expect(copy.message).toBe('mobile.session.workoutAngleMessage(mobile.session.preGeneratorLadder,40,25)');

    onSwitch();
    expect(prompt.setBoardAngle).toHaveBeenCalledWith(state.board, 40);

    // Not asked again within the same stage.
    screen.rerender(createElement(WorkoutAngleSync));
    expect(prompt.ask).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the board is already there, or cannot change angle', () => {
    state.currentUuid = 'l1';
    state.board = { uuid: 'board', angle: 40, isAngleAdjustable: true };
    render(createElement(WorkoutAngleSync));
    state.board = { uuid: 'board', angle: 25, isAngleAdjustable: false };
    render(createElement(WorkoutAngleSync));

    expect(prompt.ask).not.toHaveBeenCalled();
  });
});
