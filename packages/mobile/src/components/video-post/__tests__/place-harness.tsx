import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, vi } from 'vitest';
import type {
  ClimbVideoBoard,
  ClimbVideoBoardChoices,
  ClimbVideoWallSize,
} from '../../../lib/video-post/climb-video-requests';
import type { BoardToPost } from '../use-board-to-post';

// The log and the board of a post together, with the server, the logbook and the account as fakes. Import this before
// anything of the app: it is what puts the stand-ins in place.

export type Asked = [boardName: string, climbUuid: string, also: readonly string[], tickUuid: string | null];
const { phone } = vi.hoisted(() => ({
  phone: {
    asked: [] as unknown[],
    answer: async (_asked: unknown[]): Promise<unknown> => null,
    logs: [] as unknown[],
    savedOn: [] as unknown[],
    /** The boards in the sheet. */
    sheet: null as unknown,
    /** How big the wall can have been, or null for a climb with nothing to choose there. */
    sizes: null as unknown,
    /** The board they have on right now. */
    active: null as unknown,
  },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-log' }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../lib/graphql/hooks', () => ({ useBoardBySlug: () => ({ data: undefined }) }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: { enabled: false } }) }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: phone.active }) }));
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
import type { VideoPostTarget } from '../video-post-target';
import { usePlaceToPost, type ApprovedPlace, type PlaceToPost } from '../use-place-to-post';

export { phone };

export const listed = (uuid: string): ClimbVideoBoard => ({
  uuid,
  name: `Board ${uuid}`,
  gymUuid: null,
  gymName: null,
  seenBy: 'NOBODY',
});
/** Each log was on a board of its own, which is only in the list for that log, or for who names it. */
const BOARD_OF: Record<string, string> = { 'log-x': 'x', 'log-y': 'y' };
export const serverAnswer = ([, , also, tickUuid]: Asked): ClimbVideoBoardChoices => {
  const loggedOnUuid = (tickUuid && BOARD_OF[tickUuid]) ?? null;
  const uuids = new Set(['home', ...also, ...(loggedOnUuid ? [loggedOnUuid] : [])]);
  return { boards: [...uuids].map(listed), loggedOnUuid, wallSizes: phone.sizes as ClimbVideoWallSize[] | null };
};
export const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve));
  });

/** A send that started from the first of its logs. */
export const TARGET = {
  climb: { boardName: 'kilter', uuid: 'abc', name: 'The Slab', angle: 40, isMirror: false },
  layoutId: 1,
  isFromLog: true,
  logUuids: ['log-x'],
  difficulty: null,
  isHidden: false,
  sticker: null,
  caption: '',
};

export async function open(approved: ApprovedPlace | null = null, target: VideoPostTarget = TARGET) {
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
    pickSize: (id: number) => after(() => (phone.sheet as BoardToPost).choices?.onPickSize(id)),
    size: () => place.wallSize?.id ?? null,
    choices: () => (phone.sheet as BoardToPost).choices,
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
    sizes: null,
    active: null,
  });
});
afterEach(cleanup);
