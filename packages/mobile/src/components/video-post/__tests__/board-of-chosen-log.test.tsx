// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoBoard, ClimbVideoBoardChoices } from '../../../lib/video-post/climb-video-requests';
import type { BoardToPost } from '../use-board-to-post';

// The log and the board of one post together, with the server, the logbook and the account as fakes.

type Asked = [boardName: string, climbUuid: string, also: readonly string[], tickUuid: string | null];
const { phone } = vi.hoisted(() => ({
  phone: {
    asked: [] as unknown[],
    answer: async (_asked: unknown[]): Promise<unknown> => null,
    logs: [] as unknown[],
    savedOn: [] as unknown[],
    /** The boards in the sheet. */
    sheet: null as unknown,
  },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-log' }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-deferred-sheet-data', () => ({
  useDeferredSheetData: () => ({ data: true, visible: true, open: () => {}, close: () => {}, clearIfClosed: () => {} }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({ useBoardBySlug: () => ({ data: undefined }) }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: { enabled: false } }) }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideoBoards: (...asked: unknown[]) => {
    phone.asked.push(asked);
    return phone.answer(asked);
  },
}));
vi.mock('../../../providers/queue/queue-contexts', () => ({ useSessionBoardPath: () => '' }));
vi.mock('../../climb-videos/use-climb-logs', () => ({
  useClimbLogs: () => ({ logs: phone.logs, list: 'ready', askAgain: () => {} }),
}));
vi.mock('../../play-drawer/use-spray-tick-stats', () => ({ useSprayTickStats: () => ({ requiresGrade: false }) }));
vi.mock('../../privacy/use-publication-audience', () => ({
  usePublicationAudience: () => ({ enabled: false, audience: 'public', revisionChanged: false }),
}));
vi.mock('../PlaceSheet', () => ({
  default: ({ board }: { board: unknown }) => {
    phone.sheet = board;
    return null;
  },
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: () => false }));
vi.mock('../use-log-audience', () => ({
  useIsLogGone: () => false,
  useLogAudience: () => ({ audience: 'public', canChange: false }),
}));
vi.mock('../use-new-log-day', () => ({ useNewLogDay: () => ({}) }));
vi.mock('../use-post-audience', () => ({ usePostAudience: () => 'public' }));
vi.mock('../use-save-new-log', () => ({
  useSaveNewLog:
    () =>
    async ({ boardUuid }: { boardUuid: string | null }) =>
      phone.savedOn.push(boardUuid),
}));
vi.mock('../use-short-audience', () => ({ useShortAudience: () => ({}) }));

import { climbLog } from '../../../dev/fixtures/climb-logs';
import { usePlaceToPost, type ApprovedPlace, type PlaceToPost } from '../use-place-to-post';

const listed = (uuid: string): ClimbVideoBoard => ({
  uuid,
  name: `Board ${uuid}`,
  gymUuid: null,
  gymName: null,
  seenBy: 'NOBODY',
});
/** Each log was on a board of its own, which is only in the list for that log, or for who names it. */
const BOARD_OF: Record<string, string> = { 'log-x': 'x', 'log-y': 'y' };
const serverAnswer = ([, , also, tickUuid]: Asked): ClimbVideoBoardChoices => {
  const loggedOnUuid = (tickUuid && BOARD_OF[tickUuid]) ?? null;
  const uuids = new Set(['home', ...also, ...(loggedOnUuid ? [loggedOnUuid] : [])]);
  return { boards: [...uuids].map(listed), loggedOnUuid };
};
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve));
  });

async function open(approved: ApprovedPlace | null = null) {
  const target = {
    climb: { boardName: 'kilter', uuid: 'abc', name: 'The Slab', angle: 40, isMirror: false },
    layoutId: 1,
    isFromLog: true,
    logUuids: ['log-x'],
    difficulty: null,
    isHidden: false,
    sticker: null,
    caption: '',
  };
  let place!: PlaceToPost;
  function Page() {
    place = usePlaceToPost({ target, filmedMs: null }, approved && { approved });
    return place.sheet;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page />
    </QueryClientProvider>,
  );
  await settled();
  const after = async (change: () => void) => {
    act(change);
    await settled();
  };
  return {
    place: () => place,
    board: () => place.board?.uuid ?? null,
    pickLog: (uuid: string | null) => after(() => place.log.choices.onPick(uuid)),
    pickBoard: (uuid: string | null) => after(() => (phone.sheet as BoardToPost).choices?.onPick(uuid)),
    listed: () => (phone.sheet as BoardToPost).choices?.boards.map((board) => board.uuid),
  };
}

beforeEach(() => {
  Object.assign(phone, {
    asked: [],
    answer: async (asked: unknown[]) => serverAnswer(asked as Asked),
    logs: ['log-x', 'log-y', 'temp-1'].map((uuid, index) => climbLog(uuid, 1000 * (index + 1), { climb_uuid: 'abc' })),
    savedOn: [],
    sheet: null,
  });
});
afterEach(cleanup);

describe('the board of a new video', () => {
  it('follows the log that they choose', async () => {
    const page = await open();
    expect(page.board()).toBe('x');
    await page.pickLog('log-y');
    expect(page.board()).toBe('y');
    await page.pickLog('log-x');
    expect(page.board()).toBe('x');
  });

  it('is not the one of the log they came from while the server looks for the next', async () => {
    const page = await open();
    phone.answer = () => new Promise(() => {});
    await page.pickLog('log-y');
    expect(page.board()).toBeNull();
  });

  it('is not the one of any log for a new log, which is saved without it', async () => {
    const page = await open();
    await page.pickLog(null);
    expect([page.board(), phone.asked.at(-1)]).toEqual([null, ['kilter', 'abc', [], null]]);
    const asked = phone.asked.length;
    await act(async () => void (await page.place().log.begin()(page.board())));
    await settled();
    // Saved, it is a log with a name. It is still the new one, so nothing is asked again.
    expect([phone.savedOn, page.board(), phone.asked.length]).toEqual([[null], null, asked]);
  });

  it('is asked for without a log that is still being saved', async () => {
    const page = await open();
    await page.pickLog('temp-1');
    expect([page.board(), phone.asked.at(-1)]).toEqual([null, ['kilter', 'abc', [], null]]);
  });

  it.each(['home', 'x'])('stays the one they picked by hand (%s), whatever log they choose after it', async (own) => {
    const page = await open();
    const asked = phone.asked.length;
    await page.pickBoard(own);
    expect([page.board(), phone.asked.length]).toEqual([own, asked]);
    phone.answer = () => new Promise(() => {});
    await page.pickLog('log-y');
    expect(page.board()).toBe(own);
    phone.answer = async (question) => serverAnswer(question as Asked);
    for (const log of ['temp-1', null, 'log-x']) {
      await page.pickLog(log);
      expect([log, page.board()]).toEqual([log, own]);
    }
  });

  it('offers the board of the other log next to the one they picked', async () => {
    const page = await open();
    await page.pickBoard('x');
    await page.pickLog('log-y');
    expect([page.board(), page.listed()]).toEqual(['x', ['home', 'x', 'y']]);
  });

  it('stays none when they said so, whatever log they choose after it', async () => {
    const page = await open();
    await page.pickBoard(null);
    await page.pickLog('log-y');
    expect(page.board()).toBeNull();
  });

  it('is still what they approved earlier, also when it is of another log', async () => {
    const first = await open(null);
    const approved = { log: first.place().log.approve()!, board: listed('y') };
    cleanup();
    const again = await open(approved);
    expect([again.board(), again.place().isAsApproved]).toEqual(['y', true]);
  });
});
