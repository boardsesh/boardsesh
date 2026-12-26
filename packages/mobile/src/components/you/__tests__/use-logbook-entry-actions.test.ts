// @vitest-environment jsdom
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BottomSheet } from '../../sheet-presentation';

const translation = vi.hoisted(() => ({ t: vi.fn((key: string, _options?: unknown) => key) }));
const drawer = vi.hoisted(() => ({ getClimbActions: vi.fn() }));
const dialog = vi.hoisted(() => ({ confirm: vi.fn<(options: unknown) => Promise<boolean>>() }));
const owner = vi.hoisted(() => ({
  pending: new Set<string>(),
  actions: { getDeleteScope: vi.fn(() => 'scope'), scheduleDelete: vi.fn((_request: unknown) => true) },
}));
const board = vi.hoisted(() => ({ tickToClimb: vi.fn(), renderBoardToPlaylistConfig: vi.fn() }));

const videos = vi.hoisted(() => ({
  counts: {} as Record<string, number>,
  asked: [] as (readonly string[])[],
  isOwner: null as boolean | null,
}));
vi.mock('../../climb-videos/use-videos-on-logs', () => ({
  useVideosOnLogs: (isOwner: boolean) => {
    videos.isOwner = isOwner;
    return async (uuids: readonly string[]) => {
      videos.asked.push(uuids);
      return new Map(Object.entries(videos.counts).filter(([uuid]) => uuids.includes(uuid)));
    };
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => drawer }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => dialog.confirm }));
vi.mock('../../../providers/logbook-delete-provider', () => ({
  usePendingLogbookDeletes: () => owner.pending,
  useLogbookDeleteActions: () => owner.actions,
}));
vi.mock('../../../lib/tick-to-climb', () => ({ tickToClimb: board.tickToClimb }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({
  renderBoardToPlaylistConfig: board.renderBoardToPlaylistConfig,
}));

import { logExtras } from '../../../lib/climb-videos/log-extras';
import type { LogbookGroupUnit } from '../logbook-list-rows';
import { useLogbookEntryActions } from '../use-logbook-entry-actions';

function tick(uuid: string): AscentFeedItem {
  return { uuid, climbUuid: 'climb-1', boardType: 'kilter', layoutId: 1, angle: 40 } as AscentFeedItem;
}

const SOLO = tick('solo');
const MORNING = tick('morning');
const EVENING = tick('evening');
const GROUP: LogbookGroupUnit = { ...EVENING, groupItems: [EVENING, MORNING], groupTries: 4 };

const openSocial = vi.fn();

function renderActions(viewerIsOwner = true) {
  const rendered = renderHook(
    (props: { viewerIsOwner: boolean }) => useLogbookEntryActions({ ...props, onOpenSocial: openSocial }),
    {
      initialProps: { viewerIsOwner },
    },
  );
  const sheet = { snapToIndex: vi.fn() };
  rendered.result.current.editSheetRef.current = sheet as unknown as BottomSheet;
  return { ...rendered, sheet };
}

// The guarded delete awaits the dialog; a macrotask turn drains it.
async function settle(action: () => void) {
  await act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  openSocial.mockClear();
  translation.t.mockClear();
  drawer.getClimbActions.mockReset().mockReturnValue({ kind: 'actions' });
  dialog.confirm.mockReset().mockResolvedValue(true);
  Object.assign(videos, { counts: {}, asked: [] });
  owner.pending = new Set();
  owner.actions.scheduleDelete.mockClear();
  board.tickToClimb.mockReset().mockReturnValue({ uuid: 'climb-1' });
  board.renderBoardToPlaylistConfig
    .mockReset()
    .mockReturnValue({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 2] });
});

describe('useLogbookEntryActions', () => {
  it('opens the edit sheet at its first detent for a single entry', () => {
    const { result, sheet } = renderActions();
    act(() => result.current.handleEdit(SOLO));
    expect(result.current.editAscent).toBe(SOLO);
    expect(sheet.snapToIndex).toHaveBeenCalledWith(0);
    expect(result.current.chooser).toBeNull();
    act(() => result.current.closeEditSheet());
    expect(result.current.editAscent).toBeNull();
  });

  it('asks which entry to edit on a row that holds several, then edits the pick', () => {
    const { result, sheet } = renderActions();
    act(() => result.current.handleEdit(GROUP));
    expect(result.current.chooser).toMatchObject({ intent: 'edit', method: 'swipe' });
    expect(result.current.visibleChooserEntries).toEqual([EVENING, MORNING]);
    expect(sheet.snapToIndex).not.toHaveBeenCalled();
    act(() => result.current.handleChooserPick(MORNING));
    expect(result.current.chooser).toBeNull();
    expect(result.current.editAscent).toBe(MORNING);
  });

  it('deletes a single entry only after the confirm, with the scope it started in', async () => {
    const { result } = renderActions();
    await settle(() => result.current.handleDeleteRequest(SOLO, 'a11y'));
    expect(dialog.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'mobile.logbook.deleteTitle',
        message: 'common:ascents.deleteConfirmBoardApp',
        destructive: true,
      }),
    );
    expect(translation.t).toHaveBeenCalledWith('common:ascents.deleteConfirmBoardApp', { boardName: 'Kilter' });
    expect(owner.actions.scheduleDelete).toHaveBeenCalledWith(
      expect.objectContaining({ originScope: 'scope', uuids: ['solo'], method: 'a11y', viaChooser: false }),
    );
  });

  it.each([
    ['tension', 'Tension'],
    ['soill', 'So iLL'],
    ['decoy', 'Decoy'],
    ['touchstone', 'Touchstone'],
    ['grasshopper', 'Grasshopper'],
  ])('names %s in the swipe confirmation', async (boardType, boardName) => {
    const { result } = renderActions();
    await settle(() => result.current.handleDeleteRequest({ ...SOLO, boardType }, 'swipe'));
    expect(translation.t).toHaveBeenCalledWith('common:ascents.deleteConfirmBoardApp', { boardName });
  });

  it.each(['moonboard', 'spray', 'woods', 'quantum'])('keeps the usual confirmation on %s', async (boardType) => {
    const { result } = renderActions();
    await settle(() => result.current.handleDeleteRequest({ ...SOLO, boardType }, 'swipe'));
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'mobile.logbook.deleteConfirm' }));
  });

  it('deletes nothing when the confirm is declined or rejects, and re-arms', async () => {
    const { result } = renderActions();
    dialog.confirm.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('host gone'));
    await settle(() => result.current.handleDeleteRequest(SOLO, 'swipe'));
    await settle(() => result.current.handleDeleteRequest(SOLO, 'swipe'));
    expect(owner.actions.scheduleDelete).not.toHaveBeenCalled();
    await settle(() => result.current.handleDeleteRequest(SOLO, 'swipe'));
    expect(dialog.confirm).toHaveBeenCalledTimes(3);
    expect(owner.actions.scheduleDelete).toHaveBeenCalledTimes(1);
  });

  it('deletes every entry still on the chooser behind one confirm', async () => {
    const { result } = renderActions();
    act(() => result.current.handleDeleteRequest(GROUP, 'swipe'));
    expect(result.current.chooser).toMatchObject({ intent: 'delete' });
    expect(dialog.confirm).not.toHaveBeenCalled();
    await settle(() => result.current.handleChooserDeleteAll());
    expect(dialog.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: 'mobile.logbook.deleteAllTitle',
        message: 'mobile.logbook.deleteAllConfirmBoardApp',
        confirmLabel: 'mobile.logbook.deleteAll',
      }),
    );
    expect(translation.t).toHaveBeenCalledWith('mobile.logbook.deleteAllConfirmBoardApp', {
      boardName: 'Kilter',
      count: 2,
    });
    expect(owner.actions.scheduleDelete).toHaveBeenCalledWith(
      expect.objectContaining({ uuids: ['evening', 'morning'], viaChooser: true }),
    );
  });

  it('confirms the picked entry alone when deleting from the chooser', async () => {
    const { result } = renderActions();
    act(() => result.current.handleDeleteRequest(GROUP, 'swipe'));
    await settle(() => result.current.handleChooserPick(MORNING));
    expect(dialog.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'common:ascents.deleteConfirmBoardApp' }),
    );
    expect(owner.actions.scheduleDelete).toHaveBeenCalledWith(
      expect.objectContaining({ uuids: ['morning'], viaChooser: true }),
    );
  });

  describe('a log with a video on it', () => {
    const VIDEOS = 'common:ascents.deleteConfirmBoardApp mobile.logbook.deleteVideos';
    const scheduled = () =>
      owner.actions.scheduleDelete.mock.calls.map(([request]) => {
        const { uuids, withVideos } = request as { uuids: string[]; withVideos: ReadonlySet<string> };
        return { uuids, withVideos: [...withVideos] };
      });
    const asked = () => dialog.confirm.mock.calls.map(([question]) => (question as { message: string }).message);

    it('says that its video goes too, and then takes it along', async () => {
      videos.counts = { solo: 2 };
      const { result } = renderActions();
      await settle(() => result.current.handleDeleteRequest({ ...SOLO, climbName: 'The Slab' }, 'swipe'));
      expect(asked()).toEqual([VIDEOS]);
      expect(translation.t).toHaveBeenCalledWith('mobile.logbook.deleteVideos', { count: 2, climb: 'The Slab' });
      expect(scheduled()).toEqual([{ uuids: ['solo'], withVideos: ['solo'] }]);
    });

    it('looks for videos in their own logbook only', () => {
      renderActions(false);
      expect(videos.isOwner).toBe(false);
      renderActions();
      expect(videos.isOwner).toBe(true);
    });

    it('takes nothing along when the question said nothing, as without a signal', async () => {
      const { result } = renderActions();
      await settle(() => result.current.handleDeleteRequest(SOLO, 'swipe'));
      expect(asked()).toEqual(['common:ascents.deleteConfirmBoardApp']);
      expect(scheduled()).toEqual([{ uuids: ['solo'], withVideos: [] }]);
    });

    it('does the same for a pick from the chooser', async () => {
      videos.counts = { morning: 1, evening: 1 };
      const { result } = renderActions();
      act(() => result.current.handleDeleteRequest(GROUP, 'swipe'));
      await settle(() => result.current.handleChooserPick(MORNING));
      expect([videos.asked, asked()]).toEqual([[['morning']], [VIDEOS]]);
      expect(scheduled()).toEqual([{ uuids: ['morning'], withVideos: ['morning'] }]);
    });

    it('counts them all for Delete all, and leaves alone what it knows nothing about', async () => {
      videos.counts = { evening: 3 };
      const { result } = renderActions();
      act(() => result.current.handleDeleteRequest(GROUP, 'swipe'));
      await settle(() => result.current.handleChooserDeleteAll());
      expect(asked()).toEqual(['mobile.logbook.deleteAllConfirmBoardApp mobile.logbook.deleteAllVideos']);
      expect(translation.t).toHaveBeenCalledWith(
        'mobile.logbook.deleteAllVideos',
        expect.objectContaining({ count: 3 }),
      );
      expect(scheduled()).toEqual([{ uuids: ['evening', 'morning'], withVideos: ['evening'] }]);
    });

    it('deletes nothing, and no video either, when they say no', async () => {
      videos.counts = { solo: 1 };
      dialog.confirm.mockResolvedValueOnce(false);
      const { result } = renderActions();
      await settle(() => result.current.handleDeleteRequest(SOLO, 'swipe'));
      expect(scheduled()).toEqual([]);
    });
  });

  it('closes the chooser once every entry waits out its Undo', () => {
    const { result, rerender } = renderActions();
    act(() => result.current.handleDeleteRequest(GROUP, 'swipe'));
    owner.pending = new Set(['morning']);
    rerender({ viewerIsOwner: true });
    expect(result.current.visibleChooserEntries).toEqual([EVENING]);
    owner.pending = new Set(['morning', 'evening']);
    rerender({ viewerIsOwner: true });
    expect(result.current.chooser).toBeNull();
  });

  it("opens the climb's actions with an Edit entry row for the owner", () => {
    const { result } = renderActions();
    expect(result.current.handleOpenActions(SOLO)).toEqual({ kind: 'actions' });
    const [, boardDetails, ownerActions] = drawer.getClimbActions.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
      { onEditEntry: () => void } | undefined,
    ];
    expect(boardDetails).toEqual({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 });
    act(() => ownerActions?.onEditEntry());
    expect(result.current.editAscent).toBe(SOLO);
  });

  it("opens another climber's climb without Edit entry, and nothing when the board can't be drawn", () => {
    const { result } = renderActions(false);
    result.current.handleOpenActions(SOLO);
    expect(drawer.getClimbActions.mock.calls[0][2]).toBeUndefined();
    board.renderBoardToPlaylistConfig.mockReturnValueOnce(null);
    expect(result.current.handleOpenActions(SOLO)).toBeUndefined();
    expect(drawer.getClimbActions).toHaveBeenCalledTimes(1);
  });
});

describe('Likes and comments in the menu of a row', () => {
  const extras = { viewerLiked: false, videoCount: 0, videos: [], audience: null, likeCount: 0 } as const;
  const comments = (counts: Record<string, number>) => {
    const answers = Object.entries(counts).map(([tickUuid, commentCount]) => ({ ...extras, tickUuid, commentCount }));
    logExtras.hear(Object.keys(counts), answers, logExtras.now());
  };
  beforeEach(() => logExtras.clear());

  it('opens at once for a row with one log', () => {
    const { result } = renderActions(false);
    act(() => result.current.handleOpenSocial(SOLO));
    expect([openSocial.mock.calls, result.current.chooser]).toEqual([[[SOLO]], null]);
  });

  it('opens the only one of several that has any', () => {
    comments({ morning: 2, evening: 0 });
    const { result } = renderActions();
    act(() => result.current.handleOpenSocial(GROUP));
    expect([openSocial.mock.calls, result.current.chooser]).toEqual([[[MORNING]], null]);
  });

  it.each([
    ['none of them has any', {}],
    ['more than one has', { morning: 1, evening: 1 }],
  ])('asks which log when %s, and opens the pick', (_when, counts) => {
    comments(counts);
    const { result, sheet } = renderActions(false);
    act(() => result.current.handleOpenSocial(GROUP));
    expect(result.current.chooser).toMatchObject({ intent: 'social', entries: [EVENING, MORNING] });
    act(() => result.current.handleChooserPick(MORNING));
    expect([openSocial.mock.calls, result.current.chooser]).toEqual([[[MORNING]], null]);
    expect([sheet.snapToIndex.mock.calls, owner.actions.scheduleDelete.mock.calls]).toEqual([[], []]);
  });
});
