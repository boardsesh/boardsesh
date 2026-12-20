// @vitest-environment jsdom
import { renderHook, cleanup } from '@testing-library/react';
import { useDrawerBoardSwitch } from '../../../providers/use-drawer-board-switch';
import { describe, expect, it, afterEach, vi } from 'vitest';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import { getPlaylistRenderBoardTarget } from '../../playlists/playlist-climb-render-board';
import { fitsSharedClimb, sharedClimbAction } from '../shared-climb';
import { resolveSwitchBoardTarget } from '../switch-board-target';

const confirmSwitch = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => confirmSwitch }));
vi.mock('expo-router', () => ({ router: { dismiss: vi.fn(), push: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const linked = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 35 };
const active = { ...linked, sizeId: 17, setIds: '26,27', angle: 40 };
const small: UserBoard = {
  ...active,
  uuid: 'small',
  boardType: 'kilter',
  name: 'Small',
  slug: 'small',
  ownerId: 'owner',
  isPublic: true,
  isUnlisted: false,
  hideLocation: false,
  isOwned: true,
  isAngleAdjustable: true,
  createdAt: '2026-01-01',
  totalAscents: 0,
  uniqueClimbers: 0,
  followerCount: 0,
  commentCount: 0,
  isFollowedByMe: false,
  canEdit: true,
};
const big = { ...small, ...linked, uuid: 'large', name: 'Large' };
const holds = (board: typeof active) => getPlaylistRenderBoardTarget(board).holdsData?.map((hold) => hold.id) ?? [];
const activeHolds = new Set(holds(active));
const full = holds(linked);
const common = full.filter((id) => activeHolds.has(id));
const tall = full.filter((id) => !activeHolds.has(id));

function problem(ids: number[]): Climb {
  return {
    uuid: 'public-climb',
    boardType: 'kilter',
    layoutId: 8,
    name: 'Shared climb',
    setter_username: 'setter',
    angle: 35,
    frames: ids.map((id) => `p${id}r12`).join(''),
    difficulty: '6B',
    difficulty_error: '',
    quality_average: '',
    ascensionist_count: 0,
    stars: 0,
    benchmark_difficulty: null,
  };
}

describe('shared climb on a different wall', () => {
  it.each([10, 14])('keeps all %i common holds on the 7×10 at its own angle', (count) => {
    const climb = problem(common.slice(0, count));
    expect(common.length).toBeGreaterThanOrEqual(count);
    expect(sharedClimbAction(climb, linked, active)).toBe('show');
    expect(sharedClimbAction(climb, active, active)).toBe('put');
    expect(sharedClimbAction(climb, active, { ...active, angle: 45 })).toBe('show');
    expect(sharedClimbAction(climb, active, { ...active, setIds: '27,26' })).toBe('put');
  });
  it('checks missing placements, size and layout before offering the current wall', () => {
    const short = problem(common.slice(0, 9));
    expect(tall.length).toBeGreaterThanOrEqual(3);
    const original = problem([...common.slice(0, 9), ...tall.slice(0, 3)]);
    expect(sharedClimbAction(original, linked, active)).toBe('switch');
    expect(sharedClimbAction(original, linked, null)).toBe('switch');
    expect(sharedClimbAction(short, linked, active)).toBe('show');
    expect(fitsSharedClimb({ ...short, compatibleSizeIds: [25] }, active)).toBe(false);
    expect(fitsSharedClimb({ ...short, layoutId: 1 }, active)).toBe(false);
    expect(fitsSharedClimb({ ...short, boardType: 'tension' }, active)).toBe(false);
    expect(fitsSharedClimb(problem([]), active)).toBe(false);
    expect(fitsSharedClimb({ ...short, missingHoldCount: 1 }, active)).toBe(false);
  });
  it('rejects a same-size board with missing installed sets', () => {
    const base = { ...linked, setIds: '26,27' };
    const baseHolds = new Set(holds(base));
    const auxiliary = full.filter((id) => !baseHolds.has(id));
    expect(auxiliary.length).toBeGreaterThan(0);
    expect(sharedClimbAction(problem(auxiliary.slice(0, 1)), linked, base)).toBe('switch');
  });
  it('finds the exact eligible setup even if the first owned or nearby board has the same model', () => {
    const args = {
      climbBoard: linked,
      sharedClimb: problem(tall.slice(0, 3)),
      activeBoard: small,
      gymBoards: [{ ...small, uuid: 'also-small' }],
      ownedBoards: [small, big],
      isBoardVisible: () => true,
    };
    expect(resolveSwitchBoardTarget(args)).toMatchObject({ via: 'owned', board: big });
    expect(resolveSwitchBoardTarget({ ...args, ownedBoards: [] })?.via).toBe('picker');
    expect(resolveSwitchBoardTarget({ ...args, gymBoards: [big] })?.via).toBe('gym');
    expect(resolveSwitchBoardTarget({ ...args, isBoardVisible: () => false })).toBeNull();
  });
});

describe('shared board switch confirmation', () => {
  function setup() {
    const switchBoard = vi.fn(async () => 'switched' as const);
    const shared = { climb: problem(tall.slice(0, 3)), nonce: 1 };
    const hook = renderHook(
      ({ nonce }) =>
        useDrawerBoardSwitch({
          shared: nonce === 1 ? shared : { ...shared, nonce },
          climbBoard: linked,
          activeBoard: small,
          ownedBoards: [big],
          gymBoards: [],
          isBoardVisible: () => true,
          switchBoard,
        }),
      { initialProps: { nonce: 1 } },
    );
    return { ...hook, switchBoard };
  }
  it.each([false, true])('only persists an explicit switch (confirmed: %s)', async (confirmed) => {
    confirmSwitch.mockResolvedValueOnce(confirmed);
    const { result, switchBoard } = setup();
    const outcome = result.current.handleSwitchBoardFromDrawer(linked);
    expect(switchBoard).not.toHaveBeenCalled();
    await outcome;
    expect(switchBoard).toHaveBeenCalledTimes(Number(confirmed));
    if (confirmed) {
      expect(switchBoard).toHaveBeenCalledWith(big, small, 'switch_board_button');
    }
  });
  it('discards confirmation after another preview supersedes the link', async () => {
    confirmSwitch.mockResolvedValueOnce(true);
    const { result, rerender, switchBoard } = setup();
    const outcome = result.current.handleSwitchBoardFromDrawer(linked);
    rerender({ nonce: 2 });
    await outcome;
    expect(switchBoard).not.toHaveBeenCalled();
  });
});
