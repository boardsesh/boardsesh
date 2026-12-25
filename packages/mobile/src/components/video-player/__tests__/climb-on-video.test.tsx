// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { Climb } from '@boardsesh/shared-schema';

type Board = { boardName: string; layoutId: number; sizeId: number; setIds: string; angle: number };
const KILTER: Board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const TENSION: Board = { boardName: 'tension', layoutId: 10, sizeId: 6, setIds: '12,13', angle: 40 };

const phone = vi.hoisted(() => ({
  board: null as object | null,
  done: [] as unknown[][],
  /** What the watch history hears. */
  did: [] as string[],
  added: 'added' as string,
  dismissed: 'dismissed' as string,
  art: [] as object[],
  climb: undefined as object | undefined,
  askedFor: [] as unknown[],
  /** The boards it was fetched for. */
  fetchedFor: [] as object[],
  wall: null as object | null,
  viewer: 'me' as string | null,
  followed: new Set<string>(),
  known: true,
}));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('expo-router', () => {
  const router = { push: () => {} };
  return { useRouter: () => router };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => phone.viewer }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => ({}) }));
vi.mock('../../../db/queries/get-climb-art-local', () => ({
  readClimbArtLocal: async (_db: object, refs: object[]) => {
    phone.askedFor.push(refs);
    return phone.art;
  },
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: (words: string) => phone.done.push(['say', words]) }));
vi.mock('../../../lib/boards/climb-render-board', () => ({
  resolveClimbRenderBoard: ({ boardType }: Climb, { boardName }: Board) => ({ incompatible: boardType !== boardName }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useClimb: (asked: object | null) => {
    if (asked) {
      phone.fetchedFor.push(asked);
    }
    return { data: asked ? phone.climb : undefined };
  },
}));
vi.mock('../../../lib/spray/spray-wall-registry', () => ({
  SPRAY_BOARD_NAME: 'spray',
  getSprayWall: () => phone.wall,
}));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => (words: string) => phone.done.push(['tell', words]) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({
  openClimbInPlayDrawer: ({ climb, boardConfig }: { climb: Climb; boardConfig: Board }, _deps: object, how: object) =>
    phone.done.push(['open', climb.uuid, boardConfig.boardName, how]),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({
    boardConfig: phone.board,
    openPlayDrawer: ({ uuid }: Climb, how: object) => phone.done.push(['play drawer', uuid, how]),
  }),
}));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueActions: () => ({
    addToQueue: async (item: ClimbQueueItem) => {
      phone.done.push(['queue', item.climb.uuid]);
      return phone.added;
    },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => <i data-testid="board" /> }));
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../play-drawer/climbers/FollowClimberButton', () => ({
  FollowClimberButton: ({ log }: { log: { userId: string } }) => <button>{`Follow ${log.userId}`}</button>,
}));
vi.mock('../../play-drawer/climbers/use-followed-user-ids', () => ({
  useFollowedUserIds: () => ({ userIds: phone.followed, known: phone.known }),
}));

import { FollowOnVideo } from '../FollowOnVideo';
import { useClimbSheet } from '../use-climb-sheet';
import { useVideoClimb, type VideoClimb } from '../use-video-climb';

const PUT_ON_BOARD = 'playView.wallControl.putOnBoard';
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', boardType: 'kilter', layoutId: 1 } as Climb;
const known: VideoClimb = { climb, board: KILTER };
const closed = () => phone.done.push(['close the video']);
const dismiss = async () => {
  phone.done.push(['leave the video']);
  return { status: phone.dismissed } as { status: 'dismissed' } | { status: 'aborted' };
};

function Page({ climb: shown = known as VideoClimb | null, isOverClimb = false }) {
  const { open, sheet } = useClimbSheet({
    known: shown,
    name: 'Floats Your Boat',
    line: 'V3 · 40°',
    place: 'Kilter',
    isOverClimb,
    look: { did: (what) => void phone.did.push(what) },
    dismiss: dismiss as Parameters<typeof useClimbSheet>[0]['dismiss'],
    onClose: closed,
  });
  return (
    <>
      {open ? <button onClick={open}>the climb</button> : 'only words'}
      {sheet}
    </>
  );
}
const settled = () => act(async () => await vi.dynamicImportSettled());
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const offers = () =>
  [PUT_ON_BOARD, 'Add to queue', 'Open climb'].filter((name) => screen.queryByRole('button', { name }));
async function openSheet(page = <Page />) {
  render(page);
  await press('the climb');
}

beforeEach(() => {
  Object.assign(phone, {
    board: KILTER,
    added: 'added',
    dismissed: 'dismissed',
    art: [],
    climb: undefined,
    wall: null,
    viewer: 'me',
    followed: new Set(),
    known: true,
  });
  phone.done.length = 0;
  phone.did.length = 0;
  phone.askedFor.length = 0;
  phone.fetchedFor.length = 0;
});
afterEach(cleanup);

describe('the climb of a video', () => {
  it('is only words when this phone knows no more about it', () => {
    render(<Page climb={null} />);
    expect(document.body.textContent).toBe('only words');
  });

  it('can go on their board when it is the same kind, and not on any other or on none', async () => {
    await openSheet();
    expect(offers()).toEqual([PUT_ON_BOARD, 'Add to queue', 'Open climb']);
    for (const board of [TENSION, null]) {
      cleanup();
      phone.board = board;
      await openSheet();
      expect(offers()).toEqual(['Add to queue', 'Open climb']);
    }
  });

  it('is put on the board by the player, once the video is gone', async () => {
    await openSheet();
    await press(PUT_ON_BOARD);
    expect(phone.done).toEqual([
      ['leave the video'],
      ['play drawer', 'climb-1', { previewQueueItem: expect.objectContaining({ uuid: 'new' }), putOnBoard: true }],
    ]);
  });

  it('tells the watch history what they did with it, and not what they only looked at', async () => {
    await openSheet();
    await press('Add to queue');
    expect(phone.did).toEqual([]);
    await press(PUT_ON_BOARD);
    cleanup();
    await openSheet();
    await press('Open climb');
    expect(phone.did).toEqual(['putOnBoard', 'openedClimb']);
  });

  it('does nothing to the board when the video did not go away', async () => {
    phone.dismissed = 'aborted';
    await openSheet();
    await press(PUT_ON_BOARD);
    expect(phone.done).toEqual([['leave the video']]);
  });

  it('is queued without leaving the video, and says so', async () => {
    await openSheet();
    await press('Add to queue');
    expect(phone.done).toEqual([
      ['queue', 'climb-1'],
      ['say', 'In your queue'],
    ]);
    expect([offers(), screen.queryByRole('button', { name: 'In your queue' }) !== null]).toEqual([
      [PUT_ON_BOARD, 'Open climb'],
      true,
    ]);
  });

  it('does not say it is queued when it is not', async () => {
    phone.added = 'cancelled';
    await openSheet();
    await press('Add to queue');
    expect(phone.done).toEqual([['queue', 'climb-1']]);
    expect(offers()).toContain('Add to queue');
  });

  it('takes the sheet away before the queue asks about another board', async () => {
    phone.board = TENSION;
    await openSheet();
    await press('Add to queue');
    expect(screen.queryByRole('dialog')).toBeNull();
    // The dialog says it too, because the sheet that would is gone.
    expect(phone.done).toEqual([
      ['queue', 'climb-1'],
      ['tell', 'In your queue'],
    ]);
  });

  it('is what is under the video when they came from it, and opens on its own board from anywhere else', async () => {
    await openSheet(<Page isOverClimb />);
    await press('Open climb');
    expect(phone.done).toEqual([['close the video']]);
    cleanup();
    phone.done.length = 0;
    await openSheet();
    await press('Open climb');
    expect(phone.done).toEqual([['leave the video'], ['open', 'climb-1', 'kilter', { preview: true }]]);
  });

  it('does nothing when the sheet is just closed', async () => {
    await openSheet();
    await press('another sheet opens');
    expect([screen.queryByRole('dialog'), phone.done]).toEqual([null, []]);
  });
});

describe('what this phone knows about the climb', () => {
  const ofVideo = {
    boardName: 'kilter',
    uuid: 'climb-1',
    layoutId: null as number | null,
    name: 'x',
    angle: 25,
    isMirror: false,
    difficulty: null,
  };
  const look = (from: Parameters<typeof useVideoClimb>[1], isWanted = true, of = ofVideo) => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useVideoClimb(of, from, isWanted), { wrapper });
  };
  const asked = () => act(async () => {});

  it('is what the climb’s own page handed over, with the board it was on', async () => {
    const { boardType: _board, layoutId: _layout, ...bare } = climb;
    const { result } = look({ climb: bare as Climb, board: KILTER });
    await asked();
    expect(result.current).toEqual({ climb: { ...climb, mirrored: false }, board: KILTER });
    expect(phone.askedFor).toEqual([]);
  });

  it('is looked up on this phone from a profile, at the angle of the video', async () => {
    phone.art = [{ boardType: 'kilter', climbUuid: 'climb-1', layoutId: 1, compatibleSizeIds: [10] }];
    phone.climb = climb;
    const { result } = look({});
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(phone.askedFor).toEqual([[{ boardType: 'kilter', climbUuid: 'climb-1' }]]);
    expect(result.current?.board).toMatchObject({ boardName: 'kilter', layoutId: 1, angle: 25 });
    expect(typeof result.current?.board.setIds).toBe('string');
  });

  it('is nothing when none of their boards has it, or the climb can not be read', async () => {
    const { result } = look({});
    await asked();
    await waitFor(() => expect(phone.askedFor.length).toBe(1));
    expect(result.current).toBeNull();
    phone.art = [{ boardType: 'kilter', climbUuid: 'climb-1', layoutId: 1, compatibleSizeIds: [10] }];
    const second = look({});
    await waitFor(() => expect(phone.askedFor.length).toBe(2));
    await asked();
    expect(second.result.current).toBeNull();
  });

  it('is on the layout the server says when none of their boards has it, in the largest size', async () => {
    phone.climb = climb;
    const { result } = look({}, true, { ...ofVideo, layoutId: 8 });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.board).toMatchObject({ boardName: 'kilter', layoutId: 8, angle: 25 });
  });

  it('is on the board this phone knows, and never fetched for another one first', async () => {
    phone.art = [{ boardType: 'kilter', climbUuid: 'climb-1', layoutId: 1, compatibleSizeIds: [10] }];
    phone.climb = climb;
    const { result } = look({}, true, { ...ofVideo, layoutId: 8 });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(phone.fetchedFor.map((board) => 'layoutId' in board && board.layoutId)).not.toContain(8);
  });

  it('is nothing where the layout alone could draw another climb', async () => {
    phone.climb = climb;
    const views = [
      // Its sizes number their holds from 0 each.
      look({}, true, { ...ofVideo, boardName: 'woods', layoutId: 1 }),
      // Only its own id opens a wall.
      look({}, true, { ...ofVideo, boardName: 'spray', layoutId: 9001 }),
    ];
    await waitFor(() => expect(phone.askedFor.length).toBe(2));
    await asked();
    expect(views.map(({ result }) => result.current)).toEqual([null, null]);
    phone.wall = { wallUuid: 'wall' };
    const opened = look({}, true, { ...ofVideo, boardName: 'spray', layoutId: 9001 });
    await waitFor(() => expect(opened.result.current).not.toBeNull());
  });

  it('is not asked for where nothing is done with it, or for a climb that is not theirs to see', async () => {
    look({}, false);
    look({}, true, { ...ofVideo, uuid: '' });
    await asked();
    expect(phone.askedFor).toEqual([]);
  });
});

describe('Follow', () => {
  const kim = { id: 'kim', displayName: 'Kim', avatarUrl: null };
  const isThere = () => {
    render(<FollowOnVideo climber={kim} />);
    const found = screen.queryByRole('button', { name: 'Follow kim' }) !== null;
    cleanup();
    return found;
  };

  it('is there for someone they do not follow yet, and for nobody else', () => {
    expect(isThere()).toBe(true);
    phone.followed = new Set(['kim']);
    expect(isThere()).toBe(false);
    phone.followed = new Set();
    phone.known = false;
    expect(isThere()).toBe(false);
    phone.known = true;
    phone.viewer = 'kim';
    expect(isThere()).toBe(false);
    phone.viewer = null;
    expect(isThere()).toBe(false);
  });
});
