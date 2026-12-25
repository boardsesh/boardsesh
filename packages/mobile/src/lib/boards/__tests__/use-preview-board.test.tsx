// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const gym = vi.hoisted(() => ({ boards: undefined as unknown[] | undefined, isPlaceholderData: false }));
vi.mock('../../graphql/hooks/use-gym-boards', () => ({
  useGymBoards: (gymUuid: string | null) => (gymUuid ? { ...gym, data: gym.boards } : { data: undefined }),
}));

import { usePreviewBoard, usePreviewOpener } from '../use-preview-board';

function board(uuid: string, boardType: string, layoutId: number, gymUuid: string | null = 'gym'): UserBoard {
  return { uuid, gymUuid, boardType, layoutId, sizeId: 1, setIds: '1', angle: 40 } as unknown as UserBoard;
}
const OWN_KILTER = board('own-kilter', 'kilter', 1);
const GYM_TENSION = board('gym-tension', 'tension', 9);
const TENSION = { boardName: 'tension', layoutId: 9, sizeId: 5, setIds: '1,2', angle: 25 };
const FOLLOWING = { ...TENSION, angleFollowsClimb: true };

beforeEach(() => {
  Object.assign(gym, { boards: [OWN_KILTER], isPlaceholderData: false });
});

describe('usePreviewBoard', () => {
  const shown = (active: UserBoard | null) => renderHook(usePreviewBoardOf, { initialProps: active });
  function usePreviewBoardOf(active: UserBoard | null) {
    return usePreviewBoard(FOLLOWING, active);
  }

  it('leaves the board as it was opened while its climbs can only be looked at', () => {
    expect(shown(OWN_KILTER).result.current.board).toBe(FOLLOWING);
  });

  it('holds the angle it was opened at once the climber’s own board is that model', () => {
    const view = shown(OWN_KILTER);
    view.rerender(board('new-tension', 'tension', 9, null));
    expect(view.result.current.board).toEqual(TENSION);
  });

  it('holds it once the gym’s boards are read and that model is one of them', () => {
    const view = shown(OWN_KILTER);
    gym.boards = [OWN_KILTER, GYM_TENSION];
    view.rerender(OWN_KILTER);
    expect(view.result.current.board).toEqual(TENSION);
    expect([...view.result.current.reachableBoardKeys]).toEqual(['tension:9']);
  });

  it('keeps no board without an override', () => {
    expect(renderHook(() => usePreviewBoard(null, OWN_KILTER)).result.current.board).toBeNull();
  });
});

describe('usePreviewOpener', () => {
  const tapped = { climb: { uuid: 'tapped', angle: 50 }, climbs: [], board: { ...TENSION } };
  const openOn = (active: UserBoard | null) =>
    renderHook(() => usePreviewOpener(active)).result.current(tapped).board.angleFollowsClimb;

  it.each<[string, UserBoard | null, unknown[] | undefined, boolean, true | undefined]>([
    ['a model the gym doesn’t have', OWN_KILTER, [OWN_KILTER], false, true],
    ['another model, from a home board', board('home', 'kilter', 1, null), undefined, false, true],
    ['the climber’s own model, at any size', board('own-tension', 'tension', 9, null), undefined, false, undefined],
    ['a model the gym has too', OWN_KILTER, [OWN_KILTER, GYM_TENSION], false, undefined],
    ['a gym whose boards are not read yet', OWN_KILTER, undefined, false, undefined],
    ['a gym known only from the climber’s own boards', OWN_KILTER, [OWN_KILTER], true, undefined],
    ['a private gym, which lists nothing', OWN_KILTER, [], false, undefined],
    ['no board picked', null, undefined, false, undefined],
  ])('%s', (_case, active, boards, isPlaceholderData, follows) => {
    Object.assign(gym, { boards, isPlaceholderData });
    expect(openOn(active)).toBe(follows);
  });
});
