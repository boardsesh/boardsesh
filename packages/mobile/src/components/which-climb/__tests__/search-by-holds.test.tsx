// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/graphql/client', async () => (await import('./fake-server')).modules.client);
vi.mock(
  '../../../lib/graphql/hooks/use-session-artwork-request',
  async () => (await import('./fake-server')).modules.artwork,
);
vi.mock('../../../lib/graphql/offline-request', async () => (await import('./fake-server')).modules.offlineRequest);
vi.mock('../../../hooks/use-viewer-user-id', async () => (await import('./fake-server')).modules.viewer);
vi.mock('../../../providers/auth-provider', async () => (await import('./fake-server')).modules.auth);
vi.mock('../../../lib/graphql/hooks', async () => (await import('./fake-server')).modules.hooks());
vi.mock('../../../settings/offline-boards', async () => (await import('./fake-server')).modules.offlineBoards);
vi.mock('../../../lib/graphql/use-active-board', async () => (await import('./fake-server')).modules.activeBoard);

import type { HoldsFilter } from '@boardsesh/shared-schema';
import { boardsWithHolds, type MarkedHolds } from '../../../lib/which-climb/marked-holds';
import { boardsAsBuilt } from '../../../lib/which-climb/searched-boards';
import { projectOf } from '../../../lib/which-climb/which-climb-list';
import { ask, near } from './ask-which-climb';
import { resetServer, server } from './fake-server';
import { board, CAVE, GARAGE, sent } from './logs-and-boards';

const ANY = { ANY: 'include' } as const;
const [garage, cave] = boardsAsBuilt([GARAGE, CAVE]);
const onGarage = (holds: HoldsFilter): MarkedHolds => ({ board: garage, holds });
const marked = onGarage({ 1100: ANY });
const found = (uuids: string[], hasMore = false) => ({ climbs: uuids.map((uuid) => ({ uuid })), hasMore });

beforeEach(resetServer);
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe('useWhichClimb with holds that are marked', () => {
  it('uses the active wall link for a name and holds, then drops the linked results on a switch', async () => {
    const wall = board('Basement', {
      uuid: '83c55a13-ea5f-44a1-a569-24657a641b02',
      boardType: 'spray',
      layoutId: 433,
      sizeId: 433,
      setIds: '1',
    });
    server.activeBoard = wall;
    server.boards = [wall];
    server.climbs = ({ sprayWallUuid }) => found(sprayWallUuid === wall.uuid ? ['slab'] : []);
    const [basement] = boardsAsBuilt([wall]);
    const search = { name: 'slab', marked: { board: basement, holds: { 1100: ANY } } };
    const { keys, rerender } = ask(search);
    await waitFor(() => expect(server.searched).toHaveLength(1));
    expect(server.searched[0]).toMatchObject({ name: 'slab', holdsFilter: { 1100: ANY }, sprayWallUuid: wall.uuid });
    await waitFor(() => expect(keys()).toContain(`climb:${basement.key}:slab`));

    server.activeBoard = GARAGE;
    rerender(search);
    await waitFor(() => expect(server.searched).toHaveLength(2));
    expect(server.searched[1]).not.toHaveProperty('sprayWallUuid');
    expect(keys()).not.toContain(`climb:${basement.key}:slab`);
  });

  it('asks only the board they are on, and has their own climbs with those holds first', async () => {
    server.logs = [
      sent('has-it', -1, { layoutId: 1, frames: 'p1100r12p1200r14' }),
      sent('other', -2, { layoutId: 1, frames: 'p1200r12' }),
      sent('elsewhere', -3, { layoutId: 9, boardType: 'tension', frames: 'p1100r1' }),
      sent('unknown', -4, { layoutId: 1, frames: null }),
    ];
    server.climbs = () => found(['climb-has-it', 'slab']);
    const { keys } = ask({ marked });
    await waitFor(() => expect(keys()).toContain(`climb:${garage.key}:slab`));
    expect(keys()).toEqual(['logbook', 'log:has-it', `board:${garage.key}`, `climb:${garage.key}:slab`]);
    expect(server.searched.map(({ sizeId, holdsFilter }) => [sizeId, holdsFilter])).toEqual([[7, { 1100: ANY }]]);
  });

  it('keeps an offer on top once the board says it has those holds, and not before', async () => {
    let answer = () => {};
    server.onSearch = () => new Promise((resolve) => (answer = resolve));
    server.climbs = () => found(['climb-match', 'slab']);
    const { result, keys } = ask({ known: near(server.logs[1]), marked });
    await waitFor(() => expect(server.searched).toHaveLength(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect([result.current.state, keys()]).toEqual(['loading', []]);
    answer();
    await waitFor(() =>
      expect(keys()).toEqual(['closest', 'offer:climb-match', `board:${garage.key}`, `climb:${garage.key}:slab`]),
    );
  });

  it('drops an offer without them', async () => {
    server.climbs = () => found(['slab']);
    const { keys } = ask({ known: near(server.logs[1]), marked });
    await waitFor(() => expect(keys()).toEqual([`board:${garage.key}`, `climb:${garage.key}:slab`]));
  });

  it('has a climb that was up mirrored as mirrored', async () => {
    const hold = Object.keys(oneSided())[0];
    server.climbs = ({ holdsFilter }) => found(holdsFilter && hold in holdsFilter ? ['straight'] : ['turned']);
    const { result } = ask({ marked: { board: cave, holds: oneSided() } });
    await waitFor(() => expect(server.searched).toHaveLength(2));
    await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
    const climbs = result.current.items.flatMap((item) => (item.kind === 'climb' ? [projectOf(item)] : []));
    expect(climbs.map(({ climbUuid, isMirror }) => [climbUuid, isMirror])).toEqual([
      ['straight', false],
      ['turned', true],
    ]);
  });

  it('is narrowed down by a name', async () => {
    server.climbs = () => found(['slab']);
    ask({ name: 'slab', marked });
    await waitFor(() => expect(server.searched).toHaveLength(1));
    expect(server.searched[0]).toMatchObject({ name: 'slab', holdsFilter: { 1100: ANY } });
  });

  it('gets more of them, and starts over for other holds', async () => {
    server.climbs = ({ page }) => found([`page-${page}`], page === 0);
    const { result, rerender, keys } = ask({ marked });
    await waitFor(() => expect(keys()).toContain(`more:${garage.key}`));
    act(() => result.current.onShowMore(garage.key));
    await waitFor(() => expect(keys()).toContain(`climb:${garage.key}:page-1`));
    server.searched = [];
    rerender({ marked: onGarage({ 1200: ANY }) });
    await waitFor(() => expect(server.searched.map(({ page }) => page)).toEqual([0]));
  });

  it('has everything back once the marks are gone', async () => {
    const { rerender, keys } = ask({ marked });
    await waitFor(() => expect(server.searched).toHaveLength(1));
    rerender({ marked: null });
    await waitFor(() => expect(keys()).toEqual(expect.arrayContaining(['log:morning', 'log:match', 'log:next'])));
  });

  it('keeps the rows of one way round while the other is asked for again', async () => {
    const isAsSaved = (holdsFilter?: HoldsFilter) => Object.keys(oneSided())[0] in (holdsFilter ?? {});
    server.onSearch = ({ holdsFilter }) =>
      isAsSaved(holdsFilter) ? Promise.resolve() : Promise.reject(new Error('down'));
    server.climbs = () => found(['straight']);
    const { result } = ask({ marked: { board: cave, holds: oneSided() } });
    await waitFor(() => expect(result.current.hasFailed).toBe(true));
    const { length } = result.current.items;
    server.onSearch = () => new Promise(() => {});
    act(() => result.current.onRetry());
    await waitFor(() => expect(result.current.isLoadingMore).toBe(true));
    expect([length, result.current.items.length]).toEqual([2, 2]);
  });

  it('is ready with nothing when no climb has them, and says so when it could not look', async () => {
    const { result } = ask({ marked });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.items).toEqual([]);
    cleanup();
    server.onSearch = async () => {
      throw new Error('What');
    };
    const other = ask({ marked });
    await waitFor(() => expect(other.result.current.state).toBe('failed'));
  });
});

/** A mark on the Tension board that is another hold when it is turned around. */
function oneSided(): HoldsFilter {
  for (let id = 1; id < 2000; id++) {
    const holds: HoldsFilter = { [id]: ANY };
    if (boardsWithHolds({ board: cave, holds }).length === 2) {
      return holds;
    }
  }
  throw new Error('No hold has another half');
}
