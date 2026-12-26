// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { Climb } from '@boardsesh/shared-schema';
import type { PlayDrawerOpenOptions } from '../../play-drawer/play-drawer-types';

// Which way round a climb is goes from the video all the way to what lights the wall, through the app's own
// queue item and the play drawer's own controller. The wall and the queue read nothing but `climb.mirrored`.

const phone = vi.hoisted(() => ({
  opened: [] as { climb: object; options: object }[],
  queued: [] as object[],
  sheetArt: undefined as boolean | undefined,
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AccessibilityInfo: {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: () => {} }), router: {} }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../hooks/use-local-climb-art', () => ({ useLocalClimbArt: () => ({ data: undefined }) }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => () => {} }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../lib/boards/climb-render-board', () => ({ resolveClimbRenderBoard: () => ({ incompatible: false }) }));
vi.mock('../../../lib/graphql/hooks', () => ({ useClimb: () => ({ data: undefined }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({
    boardConfig: {},
    openPlayDrawer: (climb: object, options: object) => phone.opened.push({ climb, options }),
  }),
}));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueActions: () => ({
    addToQueue: async (item: object) => {
      phone.queued.push(item);
      return 'added';
    },
  }),
}));
vi.mock('../ClimbSheet', () => ({
  default: (sheet: Record<'onPutOnBoard' | 'onAddToQueue' | 'onOpenClimb' | 'onFullyDismissed', () => void>) => (
    <>
      <button onClick={sheet.onPutOnBoard}>put on board</button>
      <button onClick={sheet.onAddToQueue}>add</button>
      <button onClick={sheet.onOpenClimb}>open</button>
      <button onClick={sheet.onFullyDismissed}>is gone</button>
    </>
  ),
}));

import { usePlaySelectionController } from '../../play-drawer/use-play-selection-controller';
import { useClimbSheet } from '../use-climb-sheet';
import { useVideoClimb } from '../use-video-climb';

const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

/** `isMirror` is the video's. `old` is what the climb happens to say already, from the queue or a peer. */
function Page({ isMirror, old }: { isMirror: boolean; old: boolean | undefined }) {
  const climb = { uuid: 'climb-1', name: 'x', frames: 'p1r12', angle: 40, mirrored: old } as Climb;
  const ofVideo = {
    boardName: 'kilter',
    uuid: 'climb-1',
    layoutId: null,
    name: 'x',
    angle: 40,
    isMirror,
    difficulty: null,
  };
  const { open, sheet } = useClimbSheet({
    known: useVideoClimb(ofVideo, { climb, board }, true),
    name: 'x',
    line: null,
    place: null,
    isOverClimb: false,
    later: null,
    look: { did: () => {} },
    dismiss: async () => ({ status: 'dismissed' }),
    onClose: () => {},
  });
  return (
    <>
      <button onClick={open ?? undefined}>the climb</button>
      {sheet}
    </>
  );
}
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => await vi.dynamicImportSettled());
};

type DrawerInputs = Parameters<typeof usePlaySelectionController>[0];
/** The drawer as it gets the climb: how it draws it, and what it puts on the wall. */
function drawer({ climb, options }: { climb: object; options: object }) {
  const restoreMirror = vi.fn();
  const setCurrentClimb = vi.fn();
  let preview: ClimbQueueItem | null = null;
  const inputs = (): DrawerInputs => ({
    openTarget: { climb: climb as Climb, options: options as PlayDrawerOpenOptions, nonce: 1 },
    viewer: 'member',
    showBoardMismatch: false,
    preview: {
      drawerPreviewItem: preview,
      drawerPreviewSuggestionSource: null,
      setDrawerPreviewItem: (next) => void (preview = next as ClimbQueueItem | null),
      setDrawerPreviewSuggestionSource: () => {},
      setDrawerPreviewIsWallClimb: () => {},
      setSharedBrowseLatched: () => {},
    },
    queue: { currentClimbQueueItem: null, setCurrentClimb, previousClimb: vi.fn(), nextClimb: vi.fn() },
    similarTrack: { boardKey: 'kilter:1:10:1,20', committedBoardKey: 'kilter:1:10:1,20', label: 'Similar climbs' },
    navigation: {
      navigationState: { prevItem: null, nextItem: null },
      nextPreviewSource: null,
      previousPreviewSource: null,
      browseByDefault: false,
      driving: false,
      previewOnOtherBoard: false,
    },
    chrome: { clearMirror: () => {}, restoreMirror, setIsTickBarActive: () => {}, setActiveSubDrawer: () => {} },
    confirmation: {
      busyWallConfirmArmed: false,
      browseLatchActive: false,
      wallClimbUuid: null,
      displayedClimbUuid: 'climb-1',
      wallUuidAtLatchStartRef: { current: null },
      setBusyWallConfirmArmed: () => {},
      markLatchExit: () => {},
    },
    hold: { heldQueueItemUuid: null, putHeldClimbOnWall: () => {} },
    onNavigationStep: () => {},
  });
  const { result, rerender } = renderHook(usePlaySelectionController, { initialProps: inputs() });
  rerender(inputs());
  const flips = restoreMirror.mock.calls.length;
  const shown = preview as ClimbQueueItem | null;
  act(() => result.current.commitDisplayedToWall());
  return { flips, picture: shown?.climb.mirrored, wall: setCurrentClimb.mock.calls[0]?.[0].climb.mirrored };
}

beforeEach(() => {
  phone.opened.length = 0;
  phone.queued.length = 0;
});
afterEach(cleanup);

describe.each([
  { isMirror: true, old: undefined },
  { isMirror: true, old: false },
  { isMirror: false, old: undefined },
  { isMirror: false, old: true },
])('a video with isMirror $isMirror, of a climb that says $old', ({ isMirror, old }) => {
  it('puts the climb on the wall the way the drawer draws it, and the way it was climbed', async () => {
    render(<Page isMirror={isMirror} old={old} />);
    await press('the climb');
    await press('put on board');
    await press('is gone');
    expect(phone.opened).toHaveLength(1);
    expect(phone.opened[0].options).toMatchObject({
      putOnBoard: true,
      previewQueueItem: { climb: { mirrored: isMirror } },
    });
    // No flip on top of the climb's own: that one would be undone on the way to the wall.
    expect(drawer(phone.opened[0])).toEqual({ flips: 0, picture: isMirror, wall: isMirror });
  });

  it('queues it that way', async () => {
    render(<Page isMirror={isMirror} old={old} />);
    await press('the climb');
    await press('add');
    expect(phone.queued).toMatchObject([{ climb: { uuid: 'climb-1', mirrored: isMirror } }]);
  });

  it('opens it that way', async () => {
    render(<Page isMirror={isMirror} old={old} />);
    await press('the climb');
    await press('open');
    await press('is gone');
    expect(phone.opened[0].climb).toMatchObject({ mirrored: isMirror });
    expect(drawer(phone.opened[0])).toEqual({ flips: 0, picture: isMirror, wall: isMirror });
  });
});
