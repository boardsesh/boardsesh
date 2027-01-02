// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const phone = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  fontScale: 1,
  gymBoards: undefined as unknown[] | undefined,
  isGymError: false,
  askedFor: [] as (string | null)[],
  angles: {} as Record<string, number>,
}));
vi.mock('react-native', () => ({ useWindowDimensions: () => ({ fontScale: phone.fontScale }) }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => phone.params }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useGymBoards: (gymUuid: string | null) => {
    phone.askedFor.push(gymUuid);
    return {
      data: gymUuid ? phone.gymBoards : undefined,
      isLoading: gymUuid !== null && !phone.gymBoards && !phone.isGymError,
      isPlaceholderData: false,
      isFetching: false,
    };
  },
}));

vi.mock('../../../hooks/use-board-visibility', () => ({
  useIsBoardConfigVisible: () => isVisible,
}));
const isVisible = vi.hoisted(
  () =>
    ({ uuid }: { uuid?: string }) =>
      uuid !== 'hidden',
);
vi.mock('../../../lib/boards/use-remembered-board-angles', () => ({
  useRememberedBoardAngles: () => phone.angles,
}));

import { keepLoadedRowBoards } from '../../../lib/boards/picker-gym-row-params';
import { usePickerGymRow } from '../use-picker-gym-row';

const AT_CRUX = { gymUuid: 'crux', gymName: 'Crux' };
const board = (uuid: string, more: Partial<UserBoard> = AT_CRUX) =>
  ({ uuid, name: uuid, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40, ...more }) as UserBoard;
const KILTER = board('kilter');
const MOON = board('moon');
const TENSION = board('tension');
const GARAGE = board('garage', {});

const show = (more: Partial<Parameters<typeof usePickerGymRow>[0]> = {}) =>
  renderHook(() =>
    usePickerGymRow({
      showsTop: true,
      canAsk: true,
      activeBoard: KILTER,
      ownBoards: [GARAGE, KILTER],
      isMyBoardsLoading: false,
      touched: { current: false },
      ...more,
    }),
  );
const uuids = (row: ReturnType<typeof usePickerGymRow>) => row?.covers.map((cover) => cover.board.uuid);

beforeEach(() => {
  phone.params = { rowGym: 'crux', rowBoards: 'kilter' };
  phone.fontScale = 1;
  phone.gymBoards = [MOON, KILTER, TENSION];
  phone.isGymError = false;
  phone.askedFor = [];
});
afterEach(() => {
  cleanup();
  keepLoadedRowBoards([]);
});

it('has the gym’s boards, the one you’re on first, and says which the rest should leave out', () => {
  const { current } = show().result;
  expect(current).toMatchObject({ gymUuid: 'crux', gymName: 'Crux', isLoading: false, holdsHeight: false });
  expect(uuids(current)).toEqual(['kilter', 'moon', 'tension']);
  expect([...(current?.boardUuids ?? [])]).toEqual(['kilter', 'moon', 'tension']);
});

describe('no row', () => {
  it('when what opened the picker asked for none, and it doesn’t ask the gym either', () => {
    phone.params = { returnTo: '/(tabs)/climbs' };
    expect(show().result.current).toBeNull();
    expect(new Set(phone.askedFor)).toEqual(new Set([null]));
  });

  it('at a gym with one board', () => {
    phone.gymBoards = [KILTER];
    expect(show().result.current).toBeNull();
  });

  it('on a board at no gym', () => {
    phone.params = { rowBoards: 'garage' };
    expect(show({ activeBoard: GARAGE }).result.current).toBeNull();
  });

  it('offline, signed out or after a failed read', () => {
    expect(show({ showsTop: false }).result.current).toBeNull();
  });

  it('at large text, where At Crux lists the boards in rows', () => {
    phone.fontScale = 1.5;
    expect(show().result.current).toBeNull();
  });
});

it('finds the gym from the boards to lead with when the opener didn’t know it', () => {
  phone.params = { rowBoards: 'kilter' };
  expect(show().result.current?.gymUuid).toBe('crux');
});

describe('while the gym’s list is out', () => {
  it('has the boards it knows and holds its height, and more only join at the end', () => {
    phone.gymBoards = undefined;
    const { result, rerender } = show({ ownBoards: [KILTER, TENSION] });
    expect(result.current).toMatchObject({ isLoading: true, holdsHeight: true });
    expect(uuids(result.current)).toEqual(['kilter', 'tension']);
    phone.gymBoards = [MOON, KILTER, TENSION];
    rerender();
    expect(result.current).toMatchObject({ isLoading: false, holdsHeight: false });
    expect(uuids(result.current)).toEqual(['kilter', 'tension', 'moon']);
  });

  it.each([
    ['goes when the board you’re on is the only one', false, null],
    ['stays as tall as it was when a finger has been on the picker', true, ['kilter']],
  ])('%s', (_what, current, covers) => {
    phone.gymBoards = undefined;
    const { result, rerender } = show({ touched: { current } });
    expect(uuids(result.current)).toEqual(['kilter']);
    phone.gymBoards = [KILTER];
    rerender();
    expect(uuids(result.current) ?? null).toEqual(covers);
    expect(result.current?.holdsHeight ?? false).toBe(current);
  });

  it('keeps the climber’s own boards there when the list can’t be read', () => {
    phone.gymBoards = undefined;
    const { result, rerender } = show({ ownBoards: [KILTER, TENSION] });
    phone.isGymError = true;
    rerender();
    expect(result.current).toMatchObject({ isLoading: false });
    expect(uuids(result.current)).toEqual(['kilter', 'tension']);
  });
});

type RowInput = Parameters<typeof usePickerGymRow>[0];
const showWith = (initialProps: Partial<RowInput>) =>
  renderHook(
    (props: Partial<RowInput>) =>
      usePickerGymRow({
        showsTop: true,
        canAsk: true,
        activeBoard: KILTER,
        ownBoards: [],
        isMyBoardsLoading: false,
        touched: { current: false },
        ...props,
      }),
    { initialProps },
  );

it('keeps every board in its place when a pick makes one of them the climber’s', () => {
  const touched = { current: true };
  const { result, rerender } = showWith({ touched: { current: false } });
  expect(uuids(result.current)).toEqual(['kilter', 'moon', 'tension']);
  rerender({ touched, activeBoard: TENSION, ownBoards: [TENSION] });
  expect(uuids(result.current)).toEqual(['kilter', 'moon', 'tension']);
  expect(result.current?.covers.map(({ isCurrent }) => isCurrent)).toEqual([false, false, true]);
});

it.each([
  ['adds the row when the gym turns up before a touch', false, ['kilter', 'moon', 'tension']],
  ['adds no row in this visit when it turns up after one', true, null],
])('%s', (_what, current, covers) => {
  phone.params = { rowBoards: 'kilter' };
  const touched = { current };
  const bare = board('kilter', {});
  const { result, rerender } = showWith({ touched, activeBoard: bare });
  expect(result.current).toBeNull();
  rerender({ touched, activeBoard: bare, ownBoards: [KILTER] });
  expect(uuids(result.current) ?? null).toEqual(covers);
});

it('leaves out a board the climber has hidden, or may not see yet', () => {
  phone.gymBoards = [board('hidden'), MOON, KILTER];
  expect(uuids(show().result.current)).toEqual(['kilter', 'moon']);
});

it('puts the climber’s own boards first also when the gym’s list was there before them', () => {
  const { result, rerender } = showWith({ isMyBoardsLoading: true });
  expect(uuids(result.current)).toEqual(['kilter', 'moon', 'tension']);
  rerender({ isMyBoardsLoading: false, ownBoards: [KILTER, TENSION] });
  expect(uuids(result.current)).toEqual(['kilter', 'tension', 'moon']);
  // And from then on they stay.
  rerender({ isMyBoardsLoading: false, ownBoards: [KILTER, MOON, TENSION] });
  expect(uuids(result.current)).toEqual(['kilter', 'tension', 'moon']);
});

describe('a picker that asks “Which board?”', () => {
  const HOME = board('home', { gymUuid: 'far', gymName: 'Far gym' });
  const ask = (boards: UserBoard[]) => {
    phone.params = { rowGym: 'crux', rowBoards: boards.map(({ uuid }) => uuid).join(','), rowAsks: '7' };
    keepLoadedRowBoards(boards);
  };

  it('has the boards that fit from its first frame, the best fit first, and the rest of the gym after them', () => {
    phone.gymBoards = undefined;
    ask([TENSION, MOON]);
    const { result, rerender } = show({ activeBoard: HOME, ownBoards: [HOME] });
    expect(result.current).toMatchObject({ gymUuid: 'crux', gymName: 'Crux', isLoading: true });
    expect(uuids(result.current)).toEqual(['tension', 'moon']);
    phone.gymBoards = [MOON, KILTER, TENSION];
    rerender();
    expect(uuids(result.current)).toEqual(['tension', 'moon', 'kilter']);
  });

  it('has them while the climber’s own boards load, which then move none of them, and when those can’t be had', () => {
    ask([TENSION, MOON]);
    const now: Parameters<typeof show>[0] = { activeBoard: HOME, ownBoards: [], isMyBoardsLoading: true };
    const { result, rerender } = show(now);
    expect(result.current?.question).toBe('7');
    expect(uuids(result.current)).toEqual(['tension', 'moon', 'kilter']);
    Object.assign(now, { ownBoards: [HOME, board('a-new-one'), KILTER], isMyBoardsLoading: false });
    rerender();
    expect(uuids(result.current)).toEqual(['tension', 'moon', 'kilter', 'a-new-one']);
    Object.assign(now, { ownBoards: [], showsTop: false });
    rerender();
    expect(uuids(result.current)?.slice(0, 2)).toEqual(['tension', 'moon']);
  });

  it('has no row where nobody can be asked: signed out, or without a signal', () => {
    ask([TENSION, MOON]);
    expect(show({ canAsk: false }).result.current).toBeNull();
  });

  it('asks nothing in a row without one of the boards it is about', () => {
    ask([board('hidden')]);
    expect(show({ activeBoard: HOME, ownBoards: [HOME] }).result.current?.question).toBeNull();
  });

  it('has the row for one board', () => {
    phone.gymBoards = [MOON];
    ask([MOON]);
    expect(uuids(show({ activeBoard: HOME, ownBoards: [HOME] }).result.current)).toEqual(['moon']);
  });

  it('has a board that fits but is listed at the gym next door, under this gym’s name', () => {
    const nextDoor = board('next-door', { gymUuid: 'crux-2', gymName: 'Crux Annex' });
    ask([nextDoor, MOON]);
    const { current } = show({ activeBoard: HOME, ownBoards: [HOME, nextDoor] }).result;
    expect(uuids(current)).toEqual(['next-door', 'moon', 'kilter', 'tension']);
    expect(current?.gymName).toBe('Crux');
  });

  it('has the boards as rows at large text', () => {
    phone.fontScale = 1.5;
    ask([MOON, TENSION]);
    expect(show({ activeBoard: HOME }).result.current).toMatchObject({ isStacked: true });
  });
});

it('reads no boards of an opening before this one', () => {
  keepLoadedRowBoards([board('stale', { gymUuid: 'far', gymName: 'Far gym' })]);
  expect(uuids(show().result.current)).toEqual(['kilter', 'moon', 'tension']);
});
