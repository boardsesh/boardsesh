// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// New climb is a full-screen modal route. These pin its ways out and how the
// climb under it changes:
// - the header X and Android's back both leave through the same close, which
//   pops the route and then says where the climb went (a toast with Open);
// - on Details, Android's back steps back to the board instead;
// - Android's back is only taken while the editor is the focused screen;
// - opening a draft or starting a new climb changes the route's params in place
//   instead of replacing the route, which would drop the screen and present a
//   new one.

const state = vi.hoisted(() => ({
  focused: true,
  canGoBack: true,
  back: vi.fn(),
  replace: vi.fn(),
  setParams: vi.fn(),
  push: vi.fn(),
  persist: vi.fn(async () => {}),
  editableWallUuid: undefined as string | undefined,
  saveState: 'ready',
  removeMissingHolds: vi.fn(),
  dismissGhost: vi.fn(),
  ghosts: [] as Array<{ id: number; cx: number; cy: number; r: number }>,
  closeSummary: { outcome: 'draft', holdCount: 3, climbUuid: 'climb-1', notice: 'drafts' } as {
    outcome: string;
    holdCount: number;
    climbUuid: string | null;
    notice: 'drafts' | 'phone' | null;
  },
  prepareClose: vi.fn(),
  showToast: vi.fn(),
  track: vi.fn(),
  onPublished: null as null | (() => void),
  onSavedDraft: null as null | ((saved: { uuid: string; delivery?: string }) => void),
  backListeners: [] as Array<() => boolean>,
  drawer: null as null | {
    onClose: () => void;
    onAddHolds?: () => Promise<void>;
    onRemoveMissingHolds?: () => void;
    onOpenDraft: (entry: unknown) => void;
    onSeeAllDrafts: () => void;
    myClimbs: unknown;
    onLongPressHold: (holdId: number) => void;
    step: 'board' | 'details';
    onChangeStep: (step: 'board' | 'details') => void;
  },
  holdRoleId: null as number | null,
  onStartedNewClimb: null as null | (() => void),
  savedClimbUuid: undefined as string | undefined,
  navState: undefined as unknown,
  myClimbsArgs: null as null | {
    signedIn: boolean;
    currentClimbUuids: readonly (string | null | undefined)[];
    currentSlotKey: string | null;
  },
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      state.backListeners.push(handler);
      return {
        remove: () => {
          state.backListeners = state.backListeners.filter((listener) => listener !== handler);
        },
      };
    },
  },
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('expo-router', () => ({
  useIsFocused: () => state.focused,
  useNavigation: () => ({ getState: () => state.navState }),
  useRouter: () => ({
    canGoBack: () => state.canGoBack,
    back: state.back,
    replace: state.replace,
    setParams: state.setParams,
    push: state.push,
  }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: {} }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: vi.fn() }));
vi.mock('../../../lib/create-board-holds', () => ({
  getCreateBoardHolds: () => ({ holdTargets: [], boardWidth: 650, boardHeight: 1000 }),
}));
vi.mock('../../../lib/spray/use-spray-wall', () => ({ useSprayWall: () => ({ isLoading: false }) }));
vi.mock('../../../lib/spray/use-spray-wall-token', () => ({ useSprayWallToken: () => '' }));
vi.mock('../spray-climb-rules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../spray-climb-rules')>()),
  editableSprayWallUuidFor: () => state.editableWallUuid,
}));
vi.mock('../use-create-climb-screen', () => ({
  useCreateClimbScreen: ({
    onStartedNewClimb,
    onPublished,
    onSavedDraft,
  }: {
    onStartedNewClimb: () => void;
    onPublished: () => void;
    onSavedDraft: (saved: { uuid: string; delivery?: string }) => void;
  }) => {
    state.onStartedNewClimb = onStartedNewClimb;
    state.onPublished = onPublished;
    state.onSavedDraft = onSavedDraft;
    return {
      selectedBrush: 'HAND',
      setSelectedBrush: vi.fn(),
      litUpHoldsMap: { 1: {}, 2: {} },
      prepareClose: state.prepareClose,
      persistWorkingDraft: state.persist,
      savedClimb: state.savedClimbUuid ? { uuid: state.savedClimbUuid } : null,
      saveState: state.saveState,
      missingHoldIds: [42],
      removeMissingHolds: state.removeMissingHolds,
    };
  },
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: state.showToast }) }));
vi.mock('@boardsesh/board-react', () => ({ useBoardActions: () => ({ isAuthenticated: true }) }));
vi.mock('../../../lib/analytics', () => ({ track: state.track }));
vi.mock('../use-create-climb-drafts', () => ({
  useCreateClimbDrafts: () => ({
    phoneDrafts: [],
    ownDraftCount: 2,
    settled: true,
    refreshPhoneDrafts: vi.fn(),
    deleteServerDraftByUuid: vi.fn(),
  }),
}));
vi.mock('../../../lib/graphql/hooks/use-hold-heatmap', () => ({
  useHoldHeatmap: () => ({ statsByHoldId: new Map() }),
}));
vi.mock('../../../lib/offline/use-catalog-query-source', () => ({
  useCatalogQuerySourceState: () => ({ source: 'network', isResolving: false }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../search/heatmap/heatmap-search-input', () => ({ heatmapSearchInput: () => ({}) }));
vi.mock('../use-creator-my-climbs', () => ({
  useCreatorMyClimbs: (args: NonNullable<typeof state.myClimbsArgs>) => {
    state.myClimbsArgs = args;
    return { visible: args.signedIn, draftCount: null, entries: [], body: { kind: 'empty' }, expanded: false };
  },
}));
// The board choice itself is pinned in creator-draft-board.test.ts; here a
// climb names the board it should open on.
vi.mock('../creator-draft-board', () => ({
  creatorDraftEditBoard: (climb: { opensOn?: unknown }, board: unknown) => climb.opensOn ?? board,
}));
vi.mock('../CreateDrawer', () => ({
  CreateDrawer: (props: NonNullable<typeof state.drawer>) => {
    state.drawer = props;
    return null;
  },
}));
vi.mock('../HoldRoleSheet', () => ({
  HoldRoleSheet: ({ holdId }: { holdId: number | null }) => {
    state.holdRoleId = holdId;
    return null;
  },
}));
vi.mock('../use-lost-hold-ghosts', () => ({
  useLostHoldGhosts: () => ({
    ghosts: state.ghosts,
    ghostTargets: [],
    dismissGhost: state.dismissGhost,
    dismissMissingGhosts: state.dismissGhost,
  }),
}));

import { CreateClimbScreen } from '../CreateClimbScreen';

const BOARD = { boardName: 'kilter' as const, layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };

const BLANK_CLIMB_PARAMS = {
  boardName: 'kilter',
  layoutId: '1',
  sizeId: '10',
  setIds: '1,2',
  angle: '40',
  forkFrames: undefined,
  forkName: undefined,
  forkDescription: undefined,
  forkCharacteristics: undefined,
  forkParentUuid: undefined,
};

function renderScreen(source?: string) {
  return render(createElement(CreateClimbScreen, { board: BOARD, forkFrames: 'p1r12', forkName: 'Remixed', source }));
}

type ToastAction = { label: string; onPress: () => void };
function lastToast() {
  const call = state.showToast.mock.calls.at(-1) as [string, string, number | undefined, ToastAction | undefined];
  return { message: call[0], variant: call[1], action: call[3] };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.focused = true;
  state.editableWallUuid = undefined;
  state.saveState = 'ready';
  state.ghosts = [];
  state.persist.mockReset();
  state.persist.mockResolvedValue(undefined);
  state.canGoBack = true;
  state.backListeners = [];
  state.drawer = null;
  state.onStartedNewClimb = null;
  state.holdRoleId = null;
  state.closeSummary = { outcome: 'draft', holdCount: 3, climbUuid: 'climb-1', notice: 'drafts' };
  state.prepareClose.mockImplementation(() => state.closeSummary);
  state.savedClimbUuid = undefined;
  state.navState = undefined;
  state.myClimbsArgs = null;
});
afterEach(cleanup);

describe('New climb as a modal route', () => {
  it('leaves on the header X, then says the climb is in the drafts, with Open going to My climbs', () => {
    renderScreen();
    act(() => state.drawer?.onClose());
    expect(state.prepareClose).toHaveBeenCalledOnce();
    expect(state.back).toHaveBeenCalledOnce();
    expect(state.track).toHaveBeenCalledWith('Create Climb Closed', {
      outcome: 'draft',
      boardType: 'kilter',
      holdCount: 3,
    });
    const toast = lastToast();
    expect(toast.message).toBe('mobile.create.wizard.toasts.savedToDrafts');
    expect(toast.action?.label).toBe('mobile.create.wizard.toasts.open');
    toast.action?.onPress();
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/discover/smart/[type]',
      params: { type: 'CREATED_CLIMBS', source: 'other', segment: 'drafts', highlight: 'climb-1' },
    });
  });

  it('says a climb only this phone holds was kept there, with Open back into the editor', () => {
    state.closeSummary = { outcome: 'local_only', holdCount: 3, climbUuid: null, notice: 'phone' };
    renderScreen();
    act(() => state.drawer?.onClose());
    const toast = lastToast();
    expect(toast.message).toBe('mobile.create.wizard.toasts.keptOnPhone');
    toast.action?.onPress();
    // The same session: a remix reopens as that remix, so its phone slot is found.
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/create-climb',
      params: {
        ...BLANK_CLIMB_PARAMS,
        forkFrames: 'p1r12',
        forkName: 'Remixed',
        editClimbUuid: undefined,
        source: 'draft',
      },
    });
  });

  it('leaves an empty editor without a toast', () => {
    state.closeSummary = { outcome: 'empty', holdCount: 0, climbUuid: null, notice: null };
    renderScreen();
    act(() => state.drawer?.onClose());
    expect(state.back).toHaveBeenCalledOnce();
    expect(state.showToast).not.toHaveBeenCalled();
  });

  it("leaves on Android's back the same way, and takes the press", () => {
    renderScreen();
    expect(state.backListeners).toHaveLength(1);
    let handled = false;
    act(() => {
      handled = state.backListeners[0]?.() ?? false;
    });
    expect(handled).toBe(true);
    expect(state.back).toHaveBeenCalledOnce();
    expect(state.prepareClose).toHaveBeenCalledOnce();
  });

  it("steps back from Details to the board on Android's back, without leaving", () => {
    renderScreen();
    act(() => state.drawer?.onChangeStep('details'));
    expect(state.drawer?.step).toBe('details');
    let handled = false;
    act(() => {
      handled = state.backListeners[0]?.() ?? false;
    });
    expect(handled).toBe(true);
    expect(state.drawer?.step).toBe('board');
    expect(state.back).not.toHaveBeenCalled();
    expect(state.prepareClose).not.toHaveBeenCalled();
  });

  it("closes the hold-role sheet on Android's back, not the editor under it", () => {
    renderScreen();
    act(() => state.drawer?.onLongPressHold(7));
    expect(state.holdRoleId).toBe(7);
    let handled = false;
    act(() => {
      handled = state.backListeners[0]?.() ?? false;
    });
    expect(handled).toBe(true);
    expect(state.holdRoleId).toBeNull();
    expect(state.back).not.toHaveBeenCalled();
    expect(state.prepareClose).not.toHaveBeenCalled();
  });

  it('leaves the back press alone while another screen is in front', () => {
    state.focused = false;
    renderScreen();
    expect(state.backListeners).toHaveLength(0);
  });

  it('stops listening for back once the editor goes away', () => {
    const screen = renderScreen();
    screen.unmount();
    expect(state.backListeners).toHaveLength(0);
  });

  it('saves the climb on screen first, then opens an account draft in place, clearing the remix', () => {
    renderScreen();
    const entry = { kind: 'account', key: 'account:draft-1', climb: { uuid: 'draft-1', boardType: 'kilter' } };
    act(() => state.drawer?.onOpenDraft(entry));
    expect(state.prepareClose).toHaveBeenCalledOnce();
    expect(state.prepareClose.mock.invocationCallOrder[0]).toBeLessThan(state.setParams.mock.invocationCallOrder[0]);
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      editClimbUuid: 'draft-1',
      source: 'draft',
      draftOpen: expect.any(String),
    });
    expect(state.replace).not.toHaveBeenCalled();
    // Not a close: the editor stays up and says nothing.
    expect(state.back).not.toHaveBeenCalled();
    expect(state.showToast).not.toHaveBeenCalled();
    expect(state.track).toHaveBeenCalledWith('Climb Draft Opened', {
      source: 'creator_my_climbs',
      boardType: 'kilter',
      draftAgeDays: null,
      crossBoard: true,
    });
  });

  it('closes the climb being left with its outcome before switching drafts', () => {
    renderScreen();
    const entry = { kind: 'account', key: 'account:draft-1', climb: { uuid: 'draft-1', boardType: 'kilter' } };
    act(() => state.drawer?.onOpenDraft(entry));
    expect(state.track).toHaveBeenCalledWith('Create Climb Closed', {
      outcome: 'draft',
      boardType: 'kilter',
      holdCount: 3,
    });
    const events = state.track.mock.calls.map(([event]) => event);
    expect(events.indexOf('Create Climb Closed')).toBeLessThan(events.indexOf('Climb Draft Opened'));
  });

  it('opens a draft from another board on that board and angle', () => {
    renderScreen();
    const opensOn = { boardName: 'tension', layoutId: 9, sizeId: 3, setIds: '8,9', angle: 25 };
    act(() =>
      state.drawer?.onOpenDraft({
        kind: 'account',
        key: 'account:draft-2',
        climb: { uuid: 'draft-2', boardType: 'tension', opensOn },
      }),
    );
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      boardName: 'tension',
      layoutId: '9',
      sizeId: '3',
      setIds: '8,9',
      angle: '25',
      editClimbUuid: 'draft-2',
      source: 'draft',
      draftOpen: expect.any(String),
    });
  });

  it('opens a phone-only draft on the angle it was painted at', () => {
    renderScreen();
    act(() =>
      state.drawer?.onOpenDraft({
        kind: 'phone',
        key: 'phone:k',
        draft: { boardKey: 'k', board: { ...BOARD, angle: 25 }, draft: {} },
      }),
    );
    expect(state.prepareClose).toHaveBeenCalledOnce();
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      angle: '25',
      editClimbUuid: undefined,
      source: 'draft',
      // A fresh token each open, so the route remounts the editor even when
      // only the angle changed and the draft restores from its slot.
      draftOpen: expect.any(String),
    });
  });

  it('opens a phone-only draft left on another board on that board', () => {
    renderScreen();
    const board = { boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8', angle: 35 };
    act(() => state.drawer?.onOpenDraft({ kind: 'phone', key: 'phone:t', draft: { boardKey: 't', board, draft: {} } }));
    expect(state.setParams).toHaveBeenCalledWith({
      ...BLANK_CLIMB_PARAMS,
      boardName: 'tension',
      layoutId: '9',
      sizeId: '1',
      setIds: '8',
      angle: '35',
      editClimbUuid: undefined,
      source: 'draft',
      draftOpen: expect.any(String),
    });
    expect(state.track).toHaveBeenCalledWith('Climb Draft Opened', {
      source: 'creator_my_climbs',
      boardType: 'tension',
      draftAgeDays: null,
      crossBoard: true,
    });
  });

  it('gives every draft open its own token', () => {
    renderScreen();
    const entry = {
      kind: 'phone',
      key: 'phone:k',
      draft: { boardKey: 'k', board: { ...BOARD, angle: 25 }, draft: {} },
    };
    act(() => state.drawer?.onOpenDraft(entry));
    act(() => state.drawer?.onOpenDraft(entry));
    const tokens = state.setParams.mock.calls.map((call) => (call[0] as { draftOpen?: string }).draftOpen);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  it('never offers the climb on screen back to itself', () => {
    state.savedClimbUuid = 'autosaved-1';
    render(createElement(CreateClimbScreen, { board: BOARD, editClimbUuid: 'edit-1' }));
    expect(state.myClimbsArgs?.currentClimbUuids).toEqual(['edit-1', 'autosaved-1']);
    // An edit writes its own slot, not the board's new-climb one.
    expect(state.myClimbsArgs?.currentSlotKey).toBeNull();
    expect(state.myClimbsArgs?.signedIn).toBe(true);
  });

  it('See all leaves the way the X does, then opens My climbs on Drafts without a toast', () => {
    renderScreen();
    act(() => state.drawer?.onSeeAllDrafts());
    expect(state.prepareClose).toHaveBeenCalledOnce();
    expect(state.back).toHaveBeenCalledOnce();
    expect(state.track).toHaveBeenCalledWith('Create Climb Closed', {
      outcome: 'draft',
      boardType: 'kilter',
      holdCount: 3,
    });
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/discover/smart/[type]',
      params: { type: 'CREATED_CLIMBS', source: 'other', segment: 'drafts' },
    });
    expect(state.showToast).not.toHaveBeenCalled();
  });

  it('See all goes back to My climbs when the creator was opened from it, instead of stacking another', () => {
    state.navState = {
      index: 1,
      routes: [
        {
          name: '(tabs)',
          state: {
            index: 0,
            routes: [
              {
                name: 'discover',
                state: {
                  index: 1,
                  routes: [{ name: 'index' }, { name: 'smart/[type]', params: { type: 'CREATED_CLIMBS' } }],
                },
              },
            ],
          },
        },
        { name: 'create-climb' },
      ],
    };
    renderScreen();
    act(() => state.drawer?.onSeeAllDrafts());
    expect(state.back).toHaveBeenCalledOnce();
    expect(state.push).not.toHaveBeenCalled();
    expect(state.track).toHaveBeenCalledWith('Create Climb Closed', expect.anything());
  });

  it('See all still says a climb was kept on this phone, which My climbs cannot list', () => {
    state.closeSummary = { outcome: 'local_only', holdCount: 3, climbUuid: null, notice: 'phone' };
    renderScreen();
    act(() => state.drawer?.onSeeAllDrafts());
    expect(lastToast().message).toBe('mobile.create.wizard.toasts.keptOnPhone');
  });

  it('starts a new climb by changing params in place, dropping the edit and the remix', () => {
    renderScreen();
    act(() => state.onStartedNewClimb?.());
    expect(state.setParams).toHaveBeenCalledWith({ ...BLANK_CLIMB_PARAMS, editClimbUuid: undefined });
    expect(state.replace).not.toHaveBeenCalled();
  });

  it('reports the open once, with where it came from and how many drafts are waiting', () => {
    const screen = renderScreen('remix');
    screen.rerender(createElement(CreateClimbScreen, { board: BOARD, source: 'remix' }));
    const opened = state.track.mock.calls.filter(([event]) => event === 'Create Climb Opened');
    expect(opened).toEqual([['Create Climb Opened', { source: 'remix', boardType: 'kilter', ownDraftCount: 2 }]]);
  });

  it('reads an unknown source as a deep link', () => {
    renderScreen('somewhere-else');
    expect(state.track).toHaveBeenCalledWith('Create Climb Opened', {
      source: 'deep_link',
      boardType: 'kilter',
      ownDraftCount: 2,
    });
  });

  it('leaves after a publish and reports it', () => {
    renderScreen();
    act(() => state.onPublished?.());
    expect(state.back).toHaveBeenCalledOnce();
    expect(state.track).toHaveBeenCalledWith('Create Climb Closed', {
      outcome: 'published',
      boardType: 'kilter',
      holdCount: 2,
    });
  });

  it('leaves after a Draft pick and points at the drafts, or at the phone while it waits to upload', () => {
    renderScreen();
    act(() => state.onSavedDraft?.({ uuid: 'climb-9' }));
    expect(lastToast().message).toBe('mobile.create.wizard.toasts.savedToDrafts');
    act(() => state.onSavedDraft?.({ uuid: 'climb-9', delivery: 'queued' }));
    expect(lastToast().message).toBe('mobile.create.wizard.toasts.keptOnPhone');
    expect(state.track).toHaveBeenCalledWith('Create Climb Closed', {
      outcome: 'local_only',
      boardType: 'kilter',
      holdCount: 2,
    });
  });
});

describe('adding missing spray holds from the climb', () => {
  it('awaits a durable climb copy before opening the editor in Add mode', async () => {
    state.editableWallUuid = 'editable-wall';
    let finishPersist: (() => void) | undefined;
    state.persist.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishPersist = resolve;
        }),
    );
    renderScreen();
    let pending: Promise<void> | undefined;
    act(() => {
      pending = state.drawer?.onAddHolds?.();
    });
    expect(state.persist).toHaveBeenCalledOnce();
    expect(state.push).not.toHaveBeenCalled();
    await act(async () => {
      finishPersist?.();
      await pending;
    });
    expect(state.push).toHaveBeenCalledExactlyOnceWith('/boards/spray/holds?wallUuid=editable-wall&entry=climb-editor');
    expect(state.back).not.toHaveBeenCalled();
  });

  it('does not open a second task while the climb is publishing', async () => {
    state.editableWallUuid = 'editable-wall';
    state.saveState = 'saving';
    renderScreen();
    await act(async () => {
      await state.drawer?.onAddHolds?.();
    });
    expect(state.persist).not.toHaveBeenCalled();
    expect(state.push).not.toHaveBeenCalled();
  });

  it('keeps the climb open when its local save fails', async () => {
    state.editableWallUuid = 'editable-wall';
    state.persist.mockRejectedValue(new Error('Storage is full'));
    renderScreen();
    await act(async () => {
      await state.drawer?.onAddHolds?.();
    });
    expect(state.push).not.toHaveBeenCalled();
    expect(state.back).not.toHaveBeenCalled();
  });

  it('offers no entry for a wall this account cannot edit', () => {
    renderScreen();
    expect(state.drawer?.onAddHolds).toBeUndefined();
  });

  it('does not open after the climb was closed during its local save', async () => {
    state.editableWallUuid = 'editable-wall';
    let finishPersist: (() => void) | undefined;
    state.persist.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishPersist = resolve;
        }),
    );
    const view = renderScreen();
    let pending: Promise<void> | undefined;
    act(() => {
      pending = state.drawer?.onAddHolds?.();
    });
    view.unmount();
    await act(async () => {
      finishPersist?.();
      await pending;
    });
    expect(state.push).not.toHaveBeenCalled();
  });
});

it('acknowledges remix ghosts with the removed selections in one action', () => {
  state.ghosts = [{ id: 42, cx: 10, cy: 20, r: 8 }];
  renderScreen();
  act(() => state.drawer?.onRemoveMissingHolds?.());
  expect(state.dismissGhost).toHaveBeenCalledExactlyOnceWith([42]);
  expect(state.removeMissingHolds).toHaveBeenCalledOnce();
});

it('acknowledges missing remix IDs before their geometry has loaded', () => {
  state.ghosts = [];
  renderScreen();
  act(() => state.drawer?.onRemoveMissingHolds?.());
  expect(state.dismissGhost).toHaveBeenCalledExactlyOnceWith([42]);
  expect(state.removeMissingHolds).toHaveBeenCalledOnce();
});
