// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The local-autosave durability contract. Autosave used to be switched OFF in
// three states — editing an existing draft, remixing, and everything after the
// first Save — and a draft-Save deleted the on-device slot outright, so "Save,
// then kill the app" lost the lot. Each `it` below pins one half of the fix:
// which slot a mode writes, and what a save is allowed to do to that slot.

const draftStore = vi.hoisted(() => ({
  loadDraft: vi.fn(async (_key: string) => null as null | Record<string, unknown>),
  saveDraft: vi.fn(async (_key: string, _draft: Record<string, unknown>) => {}),
  clearDraft: vi.fn(async (_key: string) => {}),
  createClimbDraftKey: vi.fn((_config: { angle: number }) => 'draft-key'),
  createClimbEditDraftKey: vi.fn((boardType: string, uuid: string) => `edit:${boardType}:${uuid}`),
  createClimbForkDraftKey: vi.fn((boardKey: string) => `fork:${boardKey}`),
  isDraftStorageAvailable: vi.fn(() => true),
}));

const login = vi.hoisted(() => ({ owner: null as { userId: string; authSessionId: string } | null }));
vi.mock('../../../lib/user-storage-owner', () => ({ getCurrentUserStorageOwner: () => login.owner }));

const authCredentials = vi.hoisted(() => ({ generation: 0 }));
vi.mock('../../../lib/auth-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/auth-store')>()),
  captureAuthCredentialGeneration: () => authCredentials.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === authCredentials.generation,
}));

const appState = vi.hoisted(() => ({
  listeners: [] as Array<(state: string) => void>,
  addEventListener: vi.fn((_event: string, handler: (state: string) => void) => {
    appState.listeners.push(handler);
    return { remove: vi.fn() };
  }),
  emit(state: string) {
    appState.listeners.forEach((handler) => handler(state));
  },
}));

// `useClimb` is what edit mode seeds from, so tests that mount in edit mode have
// to drive it. Parameterised the way use-create-climb-screen-angle.test.tsx does.
const graphql = vi.hoisted(() => ({
  climb: undefined as undefined | Record<string, unknown>,
  climbFailed: false,
}));

const boardActions = vi.hoisted(() => ({
  saveClimb: vi.fn(),
  updateClimb: vi.fn(),
}));

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));

const createClimb = vi.hoisted(() => ({
  litUpHoldsMap: {} as Record<number, { state: string }>,
  frames: [{} as Record<number, { state: string }>],
  frameCount: 1,
  currentFrameIndex: 0,
  setHoldState: vi.fn(),
  generateFramesString: vi.fn(() => 'p1r12'),
  currentFrameBleString: vi.fn(() => ''),
  startingCount: 1,
  finishCount: 1,
  isValid: true,
  canSave: true,
  canPublish: true,
  resetHolds: vi.fn(),
  loadHolds: vi.fn(),
  loadFrames: vi.fn(),
  restoreWorkingFrames: vi.fn(),
  missingHoldCount: 0,
  duplicateFrame: vi.fn(),
  deleteFrame: vi.fn(),
  goToFrame: vi.fn(),
  nextFrame: vi.fn(),
  prevFrame: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  canUndo: false,
  canRedo: false,
}));

vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
// The controller reaches for nothing else from react-native — the autosave hook
// owns the only AppState use, and the announcer lives in the action bar.
vi.mock('react-native', () => ({
  AppState: { addEventListener: appState.addEventListener },
}));
// Partial, for two reasons: the controller now reads @boardsesh/board-config,
// which imports this package for real (SUPPORTED_BOARDS) — and only the two
// description helpers want stubbing here, since this suite is about which slot
// gets written, not about the `No match` wire convention. The characteristic
// helpers run for real; a hand-rolled copy of that table drifts from it the day
// a token is added.
vi.mock('@boardsesh/shared-schema', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/shared-schema')>()),
  isNoMatchClimb: () => false,
  withNoMatch: (description: string) => description,
}));
vi.mock('@boardsesh/create-climb-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/create-climb-react')>()),
  useCreateClimb: () => createClimb,
  computeCanUpdate: (savedClimb: unknown) => savedClimb != null,
  computeEditLocked: () => false,
  buildInitialFrames: () => [{}],
}));
vi.mock('@boardsesh/board-react', () => ({
  useBoardActions: () => ({
    isAuthenticated: true,
    saveClimb: boardActions.saveClimb,
    updateClimb: boardActions.updateClimb,
  }),
  isDuplicateClimbError: () => false,
}));
vi.mock('@boardsesh/graphql-client', () => ({
  GraphQLOperationError: class GraphQLOperationError extends Error {},
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ refreshAuthState: vi.fn() }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { displayName: 'Tester' } }),
  useClimb: () => ({ data: graphql.climb, isError: graphql.climbFailed }),
}));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueActions: () => ({ setCurrentClimb: vi.fn(), refreshAuthoredClimb: vi.fn() }),
}));
vi.mock('../../../providers/bluetooth-provider', () => ({
  useOptionalBluetoothContext: () => null,
}));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({
  useOptionalQuantumBluetoothState: () => null,
  useOptionalQuantumBluetoothActions: () => null,
}));
vi.mock('../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: toast.showToast }),
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => vi.fn(async () => true),
}));
vi.mock('../../../lib/climb-to-queue-item', () => ({ climbToQueueItem: () => ({}) }));
// Importing a name this factory doesn't list is an ESM error, not `undefined` —
// every export the controller pulls from the store has to appear here.
vi.mock('../../../lib/create-climb-draft-store', () => ({
  loadDraft: draftStore.loadDraft,
  saveDraft: draftStore.saveDraft,
  clearDraft: draftStore.clearDraft,
  createClimbDraftKey: draftStore.createClimbDraftKey,
  createClimbEditDraftKey: draftStore.createClimbEditDraftKey,
  createClimbForkDraftKey: draftStore.createClimbForkDraftKey,
  isDraftStorageAvailable: draftStore.isDraftStorageAvailable,
}));
vi.mock('../brush-roles', () => ({
  getPaintRoles: () => ['HAND', 'STARTING', 'FINISH'],
}));

import { useCreateClimbScreen } from '../use-create-climb-screen';

vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => true }));

const BOARD = {
  boardName: 'kilter' as const,
  layoutId: 1,
  sizeId: 10,
  setIds: '1,2',
  angle: 40,
};

/** Keys `saveDraft` was called with, in order. */
function savedKeys(): string[] {
  return draftStore.saveDraft.mock.calls.map((call) => call[0] as string);
}

beforeEach(() => {
  login.owner = null;
  authCredentials.generation = 0;
  draftStore.saveDraft.mockReset();
  draftStore.saveDraft.mockResolvedValue(undefined);
  draftStore.clearDraft.mockReset();
  draftStore.clearDraft.mockResolvedValue(undefined);
  draftStore.loadDraft.mockReset();
  draftStore.loadDraft.mockResolvedValue(null);
  draftStore.createClimbDraftKey.mockReset();
  draftStore.createClimbDraftKey.mockReturnValue('draft-key');
  boardActions.saveClimb.mockReset();
  boardActions.updateClimb.mockReset();
  graphql.climb = undefined;
  graphql.climbFailed = false;
  createClimb.missingHoldCount = 0;
  createClimb.canPublish = true;
  createClimb.canSave = true;
  createClimb.restoreWorkingFrames.mockClear();
  createClimb.frameCount = 1;
  createClimb.litUpHoldsMap = {};
  createClimb.frames = [{}];
  appState.listeners = [];
  appState.addEventListener.mockClear();
  toast.showToast.mockClear();
  draftStore.isDraftStorageAvailable.mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe('useCreateClimbScreen autosave flush', () => {
  it('flushes the pending draft on unmount instead of dropping the edit', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useCreateClimbScreen({ board: BOARD }));

    // Let the mount restore resolve so restoredRef is set.
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });

    // Edit the name; do NOT advance past the 500ms debounce.
    act(() => result.current.setName('WIP name'));
    draftStore.saveDraft.mockClear();

    // Close the drawer (unmount) within the debounce window.
    unmount();

    // The pending edit must have been persisted synchronously on unmount.
    expect(draftStore.saveDraft).toHaveBeenCalledTimes(1);
    expect(draftStore.saveDraft.mock.calls[0]?.[1]?.name).toBe('WIP name');
  });

  it('closing New climb and opening it again brings the draft back', async () => {
    // The X (or Android back) pops the modal route, which unmounts the editor.
    // Nothing asks first, because nothing is lost: the unmount flush writes the
    // slot and the next open reads it back. One in-memory store across both.
    const stored = new Map<string, Record<string, unknown>>();
    draftStore.saveDraft.mockImplementation(async (key: string, draft: Record<string, unknown>) => {
      stored.set(key, draft);
    });
    draftStore.loadDraft.mockImplementation(async (key: string) => stored.get(key) ?? null);

    const first = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    await act(async () => {});
    act(() => first.result.current.setName('Crimp project'));
    first.unmount();

    const reopened = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(reopened.result.current.name).toBe('Crimp project'));
  });

  it('flushes the pending draft when the app is backgrounded', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });

    act(() => result.current.setName('Background WIP'));
    draftStore.saveDraft.mockClear();

    act(() => appState.emit('background'));

    expect(draftStore.saveDraft).toHaveBeenCalledTimes(1);
    expect(draftStore.saveDraft.mock.calls[0]?.[1]?.name).toBe('Background WIP');
  });

  it('keeps autosaving after the first Save, carrying the saved-climb link', async () => {
    // The reported bug: Save a draft, keep painting, kill the app — everything
    // after the Save was gone, AND the Save had deleted the on-device copy too.
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    const { result, unmount } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    act(() => result.current.setName('QA autosave'));
    await act(async () => {
      await result.current.handleSave();
    });
    expect(boardActions.saveClimb).toHaveBeenCalledTimes(1);

    draftStore.saveDraft.mockClear();
    act(() => result.current.setDescription('more beta after the save'));
    unmount();

    expect(savedKeys()).toEqual(['draft-key']);
    const payload = draftStore.saveDraft.mock.calls[0]?.[1] as {
      description?: string;
      savedClimbJson?: string;
      savedPayloadSignature?: string;
    };
    expect(payload.description).toBe('more beta after the save');
    // The link back to the server row, so a relaunch UPDATES it rather than
    // creating a second copy in Open drafts.
    expect(JSON.parse(payload.savedClimbJson ?? '{}')).toMatchObject({ uuid: 'row-1' });
    expect(payload.savedPayloadSignature).toBeTypeOf('string');
  });

  it('never clears the on-device copy on a draft-Save', async () => {
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    act(() => result.current.setName('Draft save'));
    await act(async () => {
      await result.current.handleSave();
    });

    expect(draftStore.clearDraft).not.toHaveBeenCalled();
    // It is REWRITTEN instead, so the slot stays the working copy.
    expect(savedKeys()).toContain('draft-key');
  });

  it('cancels an older debounced write before linking the slot to a saved row', async () => {
    vi.useFakeTimers();
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    let finishLinkedWrite: (() => void) | undefined;
    // First write: the create's idempotency uuid, stored before the create goes
    // out. Second: the link to the row the create made, held open here.
    draftStore.saveDraft
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishLinkedWrite = resolve;
          }),
      );
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => result.current.setName('Link this working copy'));
    let pendingSave: Promise<boolean> | undefined;
    act(() => {
      pendingSave = result.current.handleSave();
    });
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) {
        await Promise.resolve();
      }
    });

    expect(draftStore.saveDraft).toHaveBeenCalledTimes(2);
    expect(draftStore.saveDraft.mock.calls[0]?.[1]).toMatchObject({ pendingClimbUuid: expect.any(String) });
    expect(draftStore.saveDraft.mock.calls[1]?.[1]).toMatchObject({
      name: 'Link this working copy',
      savedClimbJson: expect.stringContaining('row-1'),
      savedPayloadSignature: expect.any(String),
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(draftStore.saveDraft).toHaveBeenCalledTimes(2);

    await act(async () => {
      finishLinkedWrite?.();
      await pendingSave;
    });
  });

  it('uses working-copy restoration for locally saved selections', async () => {
    const frames = [{ 101: { state: 'HAND', color: '', displayColor: '' } }];
    draftStore.loadDraft.mockResolvedValue({
      framesJson: JSON.stringify(frames),
      holdsJson: JSON.stringify(frames[0]),
      name: 'Still being set',
      description: '',
      isDraft: true,
    });
    renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(createClimb.restoreWorkingFrames).toHaveBeenCalledExactlyOnceWith(frames));
  });

  it('restores a phone draft opened at its own angle and never clears its slot', async () => {
    // Picking a draft on the My climbs shelf remounts the editor on the angle the draft was painted
    // at. The fresh editor reads that slot first; nothing is written or cleared
    // before it lands, so the draft cannot be overwritten by a blank editor.
    vi.useFakeTimers();
    const frames = [{ 101: { state: 'HAND', color: '', displayColor: '' } }];
    draftStore.createClimbDraftKey.mockImplementation((config: { angle: number }) => `kilter:1:10:1,2:${config.angle}`);
    draftStore.loadDraft.mockResolvedValue({
      framesJson: JSON.stringify(frames),
      holdsJson: JSON.stringify(frames[0]),
      name: 'Painted at 30',
      description: '',
      isDraft: true,
    });
    const { result } = renderHook(() => useCreateClimbScreen({ board: { ...BOARD, angle: 30 } }));
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) {
        await Promise.resolve();
      }
    });
    expect(draftStore.loadDraft).toHaveBeenCalledWith('kilter:1:10:1,2:30');
    expect(result.current.name).toBe('Painted at 30');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(draftStore.clearDraft).not.toHaveBeenCalled();
    expect(draftStore.saveDraft.mock.calls.every((call) => call[1]?.name === 'Painted at 30')).toBe(true);
  });

  it.each([
    ['account switch', { userId: 'b', authSessionId: 'login-b' }],
    ['session rotation', { userId: 'a', authSessionId: 'new-login' }],
    ['sign-out', null],
  ] as const)('refuses a queued handoff after %s', async (_transition, nextOwner) => {
    vi.useFakeTimers();
    const originalOwner = { userId: 'a', authSessionId: 'login-a' };
    login.owner = originalOwner;
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await act(async () => {});
    act(() => result.current.setName('First edit'));
    let finishPreviousWrite: (() => void) | undefined;
    draftStore.saveDraft.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPreviousWrite = resolve;
        }),
    );
    act(() => appState.emit('background'));
    expect(draftStore.saveDraft).toHaveBeenCalledExactlyOnceWith(
      'draft-key',
      expect.objectContaining({ name: 'First edit' }),
      originalOwner,
    );
    act(() => result.current.setName('Queued before switch'));
    const refused = expect(result.current.persistWorkingDraft()).rejects.toThrow('login changed');
    login.owner = nextOwner;
    await act(async () => {
      finishPreviousWrite?.();
      await refused;
    });
    expect(draftStore.saveDraft).toHaveBeenCalledTimes(1);
  });

  it('refuses navigation if the login ends during the handoff write', async () => {
    login.owner = { userId: 'a', authSessionId: 'login-a' };
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    act(() => result.current.setName('First edit'));
    let finishWrite: (() => void) | undefined;
    draftStore.saveDraft.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
        }),
    );
    const refused = expect(result.current.persistWorkingDraft()).rejects.toThrow('login changed');
    act(() => result.current.setName('Later edit'));
    login.owner = null;
    await act(async () => {
      finishWrite?.();
      await refused;
    });
    expect(draftStore.saveDraft).toHaveBeenCalledTimes(1);
  });

  it('waits for a newer edit made while the hold-editor handoff is writing', async () => {
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    act(() => result.current.setName('First name'));

    let finishFirstWrite: (() => void) | undefined;
    let finishLatestWrite: (() => void) | undefined;
    draftStore.saveDraft
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishFirstWrite = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishLatestWrite = resolve;
          }),
      );
    const handedOff = vi.fn();
    const handoff = result.current.persistWorkingDraft().then(handedOff);
    act(() => result.current.setName('Updated during handoff'));

    await act(async () => finishFirstWrite?.());
    expect(draftStore.saveDraft.mock.calls.map(([, draft]) => draft.name)).toEqual([
      'First name',
      'Updated during handoff',
    ]);
    expect(handedOff).not.toHaveBeenCalled();
    await act(async () => {
      finishLatestWrite?.();
      await handoff;
    });
    expect(handedOff).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    'omits generic hold requirements while removed selections block saving (draft=%s)',
    async (isDraft) => {
      createClimb.missingHoldCount = 1;
      createClimb.canSave = false;
      createClimb.canPublish = false;
      const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
      await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
      act(() => {
        result.current.setName('Start and finish both painted');
        result.current.setIsDraft(isDraft);
      });
      expect(result.current.publishBlocked).toBe(false);
      expect(result.current.draftStatus?.text).toBe(
        isDraft ? 'mobile.create.autosave.onDevice' : 'mobile.create.autosave.onDevicePublish',
      );
    },
  );

  it('refuses the hold-editor handoff while a climb Save owns the session', async () => {
    let resolveSave: ((saved: unknown) => void) | undefined;
    boardActions.saveClimb.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    act(() => result.current.setName('Saving project'));
    let pendingSave: Promise<boolean> | undefined;
    act(() => {
      pendingSave = result.current.handleSave();
    });
    const writesBeforeHandoff = draftStore.saveDraft.mock.calls.length;

    await expect(result.current.persistWorkingDraft()).rejects.toThrow('already in progress');
    expect(draftStore.saveDraft).toHaveBeenCalledTimes(writesBeforeHandoff);

    await act(async () => {
      resolveSave?.({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
      await pendingSave;
    });
  });

  it('refuses the handoff when Save starts during its awaited local write', async () => {
    let resolveLocalWrite: (() => void) | undefined;
    let resolveSave: ((saved: unknown) => void) | undefined;
    boardActions.saveClimb.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    act(() => result.current.setName('Project before hold editing'));
    draftStore.saveDraft.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveLocalWrite = resolve;
        }),
    );
    const handoff = result.current.persistWorkingDraft();
    const handoffFailure = expect(handoff).rejects.toThrow('started while preserving');
    let pendingSave: Promise<boolean> | undefined;
    act(() => {
      pendingSave = result.current.handleSave();
    });

    await act(async () => {
      resolveLocalWrite?.();
      await handoffFailure;
    });
    await act(async () => {
      resolveSave?.({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
      await pendingSave;
    });
  });

  it('does not clear the slot on a publish when the payload moved mid-flight', async () => {
    // Compare-and-clear: the local write and the server round trip are
    // independent, so anything typed while the mutation was in flight would
    // otherwise be deleted by its success.
    let resolvePublish: ((value: unknown) => void) | undefined;
    boardActions.saveClimb.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePublish = resolve;
        }),
    );
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    act(() => {
      result.current.setName('Publish me');
      result.current.setIsDraft(false);
    });

    let pending: Promise<boolean> | undefined;
    act(() => {
      pending = result.current.handleSave();
    });
    // The idempotency uuid lands in the slot before the create goes out.
    await waitFor(() => expect(resolvePublish).toBeDefined());
    // ...and the climber keeps typing while the publish is in the air.
    act(() => result.current.setDescription('typed during the round trip'));
    await act(async () => {
      resolvePublish?.({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: false });
      await pending;
    });

    expect(draftStore.clearDraft).not.toHaveBeenCalled();
  });

  it('clears the slot on a publish when nothing changed mid-flight', async () => {
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: false });
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    act(() => {
      result.current.setName('Publish me');
      result.current.setIsDraft(false);
    });
    await act(async () => {
      await result.current.handleSave();
    });

    expect(draftStore.clearDraft).toHaveBeenCalledWith('draft-key', null);
  });

  it('writes a fork to its own slot and never to the shared new-climb key', async () => {
    const { result, unmount } = renderHook(() =>
      useCreateClimbScreen({ board: BOARD, forkFrames: 'p1r12', forkName: 'Original' }),
    );
    await waitFor(() => expect(result.current.name).toBe('Original remix'));

    vi.useFakeTimers();
    act(() => result.current.setDescription('forked beta'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    unmount();

    // A fork used to be locked out of autosave entirely, because writing the
    // board-config key would clobber a real new-climb WIP. Identity is in the key
    // now, so it saves — into `fork:`, never `draft-key`.
    expect(savedKeys()).toContain('fork:draft-key');
    expect(savedKeys().every((key) => key === 'fork:draft-key')).toBe(true);
  });

  it('restores a fork session from the plain creator when the new-climb slot is empty', async () => {
    // A killed remix can only be reached from a plain creator mount — the modal
    // route that carried `forkFrames` is gone by then.
    draftStore.loadDraft.mockImplementation(async (key: string) =>
      key === 'fork:draft-key'
        ? { holdsJson: '{}', framesJson: '[{}]', name: 'Rescued remix', description: '', isDraft: true }
        : null,
    );

    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));

    await waitFor(() => expect(result.current.name).toBe('Rescued remix'));
    expect(draftStore.loadDraft).toHaveBeenCalledWith('draft-key');
    expect(draftStore.loadDraft).toHaveBeenCalledWith('fork:draft-key');
    expect(draftStore.saveDraft).toHaveBeenCalledWith('draft-key', expect.objectContaining({ name: 'Rescued remix' }));
    expect(draftStore.clearDraft).toHaveBeenCalledWith('fork:draft-key');
    expect(draftStore.saveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      draftStore.clearDraft.mock.invocationCallOrder[0],
    );
  });

  it('re-attaches the saved row from the restored slot so the next save updates it', async () => {
    draftStore.loadDraft.mockImplementation(async (key: string) =>
      key === 'draft-key'
        ? {
            holdsJson: '{}',
            framesJson: '[{}]',
            name: 'Restored',
            description: '',
            isDraft: true,
            savedClimbJson: JSON.stringify({
              uuid: 'row-1',
              boardType: 'kilter',
              createdAt: null,
              publishedAt: null,
              isDraft: true,
            }),
          }
        : null,
    );
    boardActions.updateClimb.mockResolvedValue({
      uuid: 'row-1',
      createdAt: null,
      publishedAt: null,
      isDraft: true,
    });

    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(result.current.name).toBe('Restored'));

    // Legacy linked payloads predate savedPayloadSignature. They must be treated
    // conservatively as phone-only until the next successful explicit save.
    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits');

    await act(async () => {
      await result.current.handleSave();
    });

    // Without the re-attach this would take the create branch and leave a
    // duplicate row in Open drafts.
    expect(boardActions.updateClimb).toHaveBeenCalledTimes(1);
    expect(boardActions.saveClimb).not.toHaveBeenCalled();
  });

  it('ignores a corrupt saved-climb link but still restores the paint', async () => {
    draftStore.loadDraft.mockImplementation(async (key: string) =>
      key === 'draft-key'
        ? {
            holdsJson: '{}',
            framesJson: '[{}]',
            name: 'Corrupt link',
            description: '',
            isDraft: true,
            savedClimbJson: '{not json',
          }
        : null,
    );
    boardActions.saveClimb.mockResolvedValue({ uuid: 'new', createdAt: null, publishedAt: null, isDraft: true });

    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(result.current.name).toBe('Corrupt link'));

    await act(async () => {
      await result.current.handleSave();
    });
    expect(boardActions.saveClimb).toHaveBeenCalledTimes(1);
  });

  it('restores route mode on a draft that never got its second frame', async () => {
    // The single case the persisted `routeMode` flag exists for. Route-ness is
    // inferred from `frames.length > 1` everywhere else, which cannot express the
    // state a setter is in between choosing "Make it a route" and adding frame
    // two — so without the flag, backgrounding the app there would drop them
    // silently back to a boulder and take the transport away.
    draftStore.loadDraft.mockImplementation((key: string) =>
      Promise.resolve(
        key === 'draft-key'
          ? {
              holdsJson: '{}',
              framesJson: '[{}]',
              name: 'One frame so far',
              description: '',
              isDraft: true,
              routeMode: true,
              framesPaceMs: 2_000,
            }
          : null,
      ),
    );

    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(result.current.name).toBe('One frame so far'));

    expect(result.current.routeMode).toBe(true);
    expect(result.current.showRouteTransport).toBe(true);
    expect(result.current.framesPaceMs).toBe(2_000);
  });

  it("keeps a synced climb's pace when it is slower than the slider allows", async () => {
    // The authoring slider tops out at 10s, but that bounds what this control
    // can PRODUCE, not what a climb may hold: Aurora climbs arrive with whatever
    // pace their setter chose and the server accepts up to 30s so they survive a
    // round trip. Clamping on load would halve a 20s route the next time its
    // owner opened it and saved an unrelated edit — with nothing on screen to
    // say anything had changed.
    graphql.climb = {
      uuid: 'climb-slow',
      name: 'Slow Aurora Route',
      description: '',
      frames: 'p1r12,"p2r13',
      is_draft: true,
      created_at: null,
      published_at: null,
      framesPace: 20_000,
    };

    createClimb.frameCount = 2;

    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-slow' }));
    await waitFor(() => expect(result.current.name).toBe('Slow Aurora Route'));

    // 20s, not the slider's 10s ceiling.
    expect(result.current.framesPaceMs).toBe(20_000);

    // Deliberately not asserting draftStatus here: this suite's editor mock holds
    // a fixed single-frame `frames` array and a no-op `loadFrames`, so `framesJson`
    // can never match a two-frame server row whatever the pace does. That would
    // pin the mock, not the product.
  });

  it('autosaves an edit session into its own identity-keyed slot', async () => {
    graphql.climb = {
      uuid: 'climb-9',
      name: 'Server name',
      description: '',
      frames: 'p1r12',
      is_draft: true,
      created_at: null,
      published_at: null,
    };

    const { result, unmount } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(result.current.name).toBe('Server name'));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalledWith('edit:kilter:climb-9'));

    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.inAccount');

    draftStore.saveDraft.mockClear();
    act(() => result.current.setName('Edited name'));
    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits');
    unmount();

    // Editing a draft had NO autosave at all before — and the edit path is the
    // common one, since tapping a row in Open drafts lands here.
    expect(savedKeys()).toEqual(['edit:kilter:climb-9']);
    expect(draftStore.saveDraft.mock.calls[0]?.[1]?.name).toBe('Edited name');
  });

  it('applies the stored edit slot over the server copy, and writes nothing before it lands', async () => {
    // THE ordering hazard. `restoredRef` must open only after the `edit:` slot has
    // been applied: any earlier and the next debounce tick writes the freshly
    // fetched SERVER copy into the slot, destroying the unflushed edits this
    // restore exists to recover — silently. Reverse the ordering in
    // use-create-climb-screen.ts and both assertions below fail.
    graphql.climb = {
      uuid: 'climb-9',
      name: 'Server name',
      description: 'server beta',
      frames: 'p1r12',
      is_draft: true,
      created_at: null,
      published_at: null,
    };
    let releaseSlot: ((value: Record<string, unknown> | null) => void) | undefined;
    draftStore.loadDraft.mockImplementation(
      (key: string) =>
        new Promise((resolve) => {
          if (key !== 'edit:kilter:climb-9') {
            resolve(null);
            return;
          }
          releaseSlot = resolve;
        }),
    );

    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(result.current.name).toBe('Server name'));
    await waitFor(() => expect(releaseSlot).toBeDefined());

    // While the slot is still in flight nothing may be persisted — the only
    // payload available right now is the server copy.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    expect(draftStore.saveDraft).not.toHaveBeenCalled();

    await act(async () => {
      releaseSlot?.({
        holdsJson: '{}',
        framesJson: '[{}]',
        name: 'Unflushed local name',
        description: 'local beta',
        isDraft: true,
      });
      await Promise.resolve();
    });

    // The local slot wins over the server copy...
    await waitFor(() => expect(result.current.name).toBe('Unflushed local name'));
    // ...and no write ever carried the server copy into the slot.
    expect(draftStore.saveDraft.mock.calls.every((call) => call[1]?.name !== 'Server name')).toBe(true);
  });

  it('moves to the new angle slot with the saved-row link, leaving the old angle alone', async () => {
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    draftStore.createClimbDraftKey.mockImplementation((config: { angle: number }) => `kilter:1:10:1,2:${config.angle}`);

    const { result, rerender, unmount } = renderHook(
      (props: { angle: number }) => useCreateClimbScreen({ board: { ...BOARD, angle: props.angle } }),
      { initialProps: { angle: 40 } },
    );
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    act(() => result.current.setName('Angled'));
    await act(async () => {
      await result.current.handleSave();
    });

    draftStore.saveDraft.mockClear();
    rerender({ angle: 25 });
    act(() => result.current.setDescription('at the new angle'));
    unmount();

    // Each angle owns its own slot. The climb is still the same climb, so the
    // new slot keeps the row link and the next save updates that row instead of
    // creating a second draft.
    expect(savedKeys()).toEqual(['kilter:1:10:1,2:25']);
    expect(draftStore.saveDraft.mock.calls[0]?.[1]?.savedClimbJson).toContain('row-1');
  });

  it('moves an autosaved draft to a synced angle instead of creating a second draft', async () => {
    vi.useFakeTimers();
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    boardActions.updateClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    createClimb.litUpHoldsMap = { 12: { state: 'STARTING' } };
    createClimb.frames = [{ 12: { state: 'STARTING' } }];
    const { result, rerender } = renderHook(
      (props: { angle: number }) => useCreateClimbScreen({ board: { ...BOARD, angle: props.angle } }),
      { initialProps: { angle: 40 } },
    );
    await act(async () => {
      await Promise.resolve();
    });
    act(() => result.current.setName('Angled'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    await act(async () => {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
    });
    expect(boardActions.saveClimb).toHaveBeenCalledTimes(1);

    // The session moves everyone to 25°.
    rerender({ angle: 25 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    await act(async () => {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
    });

    expect(boardActions.saveClimb).toHaveBeenCalledTimes(1);
    expect(boardActions.updateClimb).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'row-1', angle: 25 }));
  });

  it('says where the climb went on close: nowhere, this phone, or the account drafts', async () => {
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    // Empty editor: nothing to lose, nothing to say.
    expect(result.current.prepareClose()).toEqual({ outcome: 'empty', holdCount: 0, climbUuid: null, notice: null });

    // Painted but not in the account yet, and offline: kept on this phone.
    createClimb.litUpHoldsMap = { 12: { state: 'STARTING' } };
    createClimb.frames = [{ 12: { state: 'STARTING' } }];
    act(() => onlineManager.setOnline(false));
    act(() => result.current.setName('Unsaved WIP'));
    expect(result.current.prepareClose()).toMatchObject({ outcome: 'local_only', holdCount: 1, notice: 'phone' });
    expect(boardActions.saveClimb).not.toHaveBeenCalled();
    act(() => onlineManager.setOnline(true));

    // In the account as a draft, nothing newer on the phone: "Saved to your
    // drafts", and the phone slot is let go so the next New climb opens blank.
    await act(async () => {
      await result.current.handleSave('draft');
    });
    draftStore.clearDraft.mockClear();
    expect(result.current.prepareClose()).toEqual({
      outcome: 'draft',
      holdCount: 1,
      climbUuid: 'row-1',
      notice: 'drafts',
    });
    await waitFor(() => expect(draftStore.clearDraft).toHaveBeenCalled());
  });

  it('sends a climb not uploaded yet on close when signed in and online', async () => {
    boardActions.saveClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    createClimb.litUpHoldsMap = { 12: { state: 'STARTING' } };
    createClimb.frames = [{ 12: { state: 'STARTING' } }];
    act(() => result.current.setName('Close before the timer'));

    let summary: ReturnType<typeof result.current.prepareClose> | undefined;
    act(() => {
      summary = result.current.prepareClose();
    });
    expect(summary).toMatchObject({ outcome: 'local_only', notice: 'drafts' });
    await waitFor(() =>
      expect(boardActions.saveClimb).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Close before the timer', is_draft: true }),
      ),
    );
  });

  it('sends edits made during an in-flight autosave once it returns', async () => {
    vi.useFakeTimers();
    let finishFirst: ((value: unknown) => void) | undefined;
    boardActions.saveClimb.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve;
        }),
    );
    boardActions.updateClimb.mockResolvedValue({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
    createClimb.litUpHoldsMap = { 12: { state: 'STARTING' } };
    createClimb.frames = [{ 12: { state: 'STARTING' } }];
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => result.current.setName('First'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(boardActions.saveClimb).toHaveBeenCalledTimes(1);

    // Typed while the first upload is still on the wire, and its timer fires
    // before that upload returns.
    act(() => result.current.setDescription('typed mid-flight'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(boardActions.updateClimb).not.toHaveBeenCalled();

    await act(async () => {
      finishFirst?.({ uuid: 'row-1', createdAt: null, publishedAt: null, isDraft: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
    });
    expect(boardActions.saveClimb).toHaveBeenCalledTimes(1);
    expect(boardActions.updateClimb).toHaveBeenCalledWith(
      expect.objectContaining({ uuid: 'row-1', description: 'typed mid-flight' }),
    );
  });

  it('says nothing was kept on close when nothing could be stored in the first place', async () => {
    // Signed-out expo-web writes nothing at all, so promising a kept draft would
    // be a lie. The status line already says "Sign in to keep this draft".
    draftStore.isDraftStorageAvailable.mockReturnValue(false);
    // No account write to fall back on either.
    onlineManager.setOnline(false);
    createClimb.litUpHoldsMap = { 12: { state: 'STARTING' } };
    createClimb.frames = [{ 12: { state: 'STARTING' } }];
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    act(() => result.current.setName('Anonymous WIP'));
    expect(result.current.prepareClose()).toMatchObject({ outcome: 'local_only', notice: null });
    expect(result.current.draftStatus).toEqual({
      text: 'mobile.create.autosave.notStored',
      tone: 'warning',
      announce: true,
    });
  });

  it('blocks publishing a climb with no start or finish, and says why', async () => {
    // `isValid` is `totalHolds > 0` and SaveClimbInputSchema checks neither end,
    // so without this a one-hold blob is one tap from being a public climb.
    createClimb.canPublish = false;
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());
    act(() => result.current.setName('One blob'));

    // Next needs a start and a finish from the first hold on, so the line that
    // names them is up whatever the climb is now.
    expect(result.current.publishBlocked).toBe(true);
    expect(result.current.draftStatus).toEqual({
      text: 'mobile.create.publish.blocked',
      tone: 'warning',
      announce: true,
      yieldsToHeatmap: true,
    });

    await act(async () => {
      await result.current.handleSave('published');
    });
    expect(boardActions.saveClimb).not.toHaveBeenCalled();

    // A draft save is unaffected: drafts stay cheap.
    await act(async () => {
      await result.current.handleSave('draft');
    });
    expect(boardActions.saveClimb).toHaveBeenCalledWith(expect.objectContaining({ is_draft: true }));

    createClimb.canPublish = true;
  });

  it('restores the edit slot before autosaving when the climb never loads', async () => {
    // If the query fails permanently — offline, or the row is gone — the seed
    // effect never runs. Gate autosave on it and the whole edit session silently
    // stops saving: paint, kill the app, lose everything. That is the exact
    // failure this change exists to remove, so the gate opens on the failure too.
    graphql.climb = undefined;
    graphql.climbFailed = true;
    draftStore.loadDraft.mockResolvedValue({
      holdsJson: '{}',
      framesJson: '[{}]',
      name: 'Recovered offline edit',
      description: 'phone beta',
      isDraft: true,
    });

    const { result, unmount } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(result.current.name).toBe('Recovered offline edit'));
    expect(draftStore.saveDraft).not.toHaveBeenCalled();
    act(() => result.current.setName('Painted while offline'));
    unmount();

    expect(savedKeys()).toEqual(['edit:kilter:climb-9']);
    expect(draftStore.saveDraft.mock.calls[0]?.[1]?.name).toBe('Painted while offline');
  });

  it('does not overwrite a failure-restored edit when the server retry later succeeds', async () => {
    graphql.climbFailed = true;
    draftStore.loadDraft.mockResolvedValue({
      holdsJson: '{}',
      framesJson: '[{}]',
      name: 'Recovered offline edit',
      description: 'phone beta',
      isDraft: true,
    });

    const { result, rerender } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(result.current.name).toBe('Recovered offline edit'));

    graphql.climbFailed = false;
    graphql.climb = {
      uuid: 'climb-9',
      name: 'Older server name',
      description: 'server beta',
      frames: 'p1r12',
      is_draft: true,
      created_at: null,
      published_at: null,
    };
    rerender();

    await waitFor(() => expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits'));
    expect(result.current.name).toBe('Recovered offline edit');
  });

  it('keeps current-session edits when a found failure restore finishes late', async () => {
    graphql.climbFailed = true;
    let finishRestore: ((draft: Record<string, unknown> | null) => void) | undefined;
    draftStore.loadDraft.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRestore = resolve;
        }),
    );

    const { result, rerender } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(finishRestore).toBeDefined());
    act(() => result.current.setName('Typed while storage was loading'));

    graphql.climbFailed = false;
    graphql.climb = {
      uuid: 'climb-9',
      name: 'Server retry',
      description: 'server beta',
      frames: 'p1r12',
      is_draft: true,
      created_at: null,
      published_at: null,
    };
    rerender();

    await act(async () => {
      finishRestore?.({
        holdsJson: '{}',
        framesJson: '[{}]',
        name: 'Phone copy still loading',
        description: 'phone beta',
        isDraft: true,
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.name).toBe('Typed while storage was loading'));
    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits');
  });

  it('keeps current-session edits when an empty failure restore finishes late', async () => {
    graphql.climbFailed = true;
    let finishRestore: ((draft: null) => void) | undefined;
    draftStore.loadDraft.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRestore = resolve;
        }),
    );
    const { result, rerender } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(finishRestore).toBeDefined());
    act(() => result.current.setName('Typed before empty result'));

    await act(async () => {
      finishRestore?.(null);
      await Promise.resolve();
    });
    graphql.climbFailed = false;
    graphql.climb = {
      uuid: 'climb-9',
      name: 'Older server name',
      description: 'server beta',
      frames: 'p1r12',
      is_draft: true,
      created_at: null,
      published_at: null,
    };
    rerender();

    await waitFor(() => expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits'));
    expect(result.current.name).toBe('Typed before empty result');
  });

  it('arms autosave for an edit made while the failure restore was pending', async () => {
    graphql.climbFailed = true;
    let finishRestore: ((draft: null) => void) | undefined;
    draftStore.loadDraft.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRestore = resolve;
        }),
    );
    const { result, unmount } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(finishRestore).toBeDefined());
    act(() => result.current.setName('Typed before restore opened'));

    await act(async () => {
      finishRestore?.(null);
      await Promise.resolve();
    });
    draftStore.saveDraft.mockClear();
    unmount();

    expect(draftStore.saveDraft).toHaveBeenCalledWith(
      'edit:kilter:climb-9',
      expect.objectContaining({ name: 'Typed before restore opened' }),
      null,
    );
  });

  it('keeps edits made after an empty offline restore when the server retry succeeds', async () => {
    graphql.climbFailed = true;
    draftStore.loadDraft.mockResolvedValue(null);
    const { result, rerender } = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9' }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalledWith('edit:kilter:climb-9'));

    act(() => result.current.setName('Typed while offline'));
    graphql.climbFailed = false;
    graphql.climb = {
      uuid: 'climb-9',
      name: 'Older server name',
      description: 'server beta',
      frames: 'p1r12',
      is_draft: true,
      created_at: null,
      published_at: null,
    };
    rerender();

    await waitFor(() => expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits'));
    expect(result.current.name).toBe('Typed while offline');
  });

  it('leaves edit identity before starting a fresh climb', async () => {
    graphql.climbFailed = true;
    draftStore.loadDraft.mockResolvedValue({
      holdsJson: '{}',
      framesJson: '[{}]',
      name: 'Offline edit',
      description: '',
      isDraft: true,
    });
    const onStartedNewClimb = vi.fn();
    const { result } = renderHook(() =>
      useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9', onStartedNewClimb }),
    );
    await waitFor(() => expect(result.current.name).toBe('Offline edit'));

    act(() => result.current.handleNewClimb());
    await act(async () => {
      result.current.confirmNewClimb();
      await Promise.resolve();
    });

    expect(draftStore.clearDraft).toHaveBeenCalledWith('edit:kilter:climb-9', null);
    expect(onStartedNewClimb).toHaveBeenCalledTimes(1);
  });

  it('does not navigate after a pending Start new clear outlives the screen', async () => {
    graphql.climbFailed = true;
    draftStore.loadDraft.mockResolvedValue({
      holdsJson: '{}',
      framesJson: '[{}]',
      name: 'Offline edit',
      description: '',
      isDraft: true,
    });
    let finishClear: (() => void) | undefined;
    draftStore.clearDraft.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishClear = resolve;
        }),
    );
    const onStartedNewClimb = vi.fn();
    const { result, unmount } = renderHook(() =>
      useCreateClimbScreen({ board: BOARD, editClimbUuid: 'climb-9', onStartedNewClimb }),
    );
    await waitFor(() => expect(result.current.name).toBe('Offline edit'));

    act(() => result.current.handleNewClimb());
    act(() => result.current.confirmNewClimb());
    unmount();
    await act(async () => {
      finishClear?.();
      await Promise.resolve();
    });

    expect(onStartedNewClimb).not.toHaveBeenCalled();
  });

  it('drops the slot this session owns when starting a new climb, not always the new-climb one', async () => {
    // Clearing only the board-config key left an abandoned fork slot behind, and
    // the plain creator's fork fallback would then resurrect it as a ghost draft
    // on the next open.
    const { result } = renderHook(() =>
      useCreateClimbScreen({ board: BOARD, forkFrames: 'p1r12', forkName: 'Original' }),
    );
    await waitFor(() => expect(result.current.name).toBe('Original remix'));
    draftStore.clearDraft.mockClear();

    // A fork carries content and no saved row, so this asks inline first.
    act(() => result.current.handleNewClimb());
    await act(async () => {
      result.current.confirmNewClimb();
      await Promise.resolve();
    });

    expect(draftStore.clearDraft).toHaveBeenCalledWith('fork:draft-key', null);
    expect(draftStore.clearDraft).not.toHaveBeenCalledWith('draft-key', null);
  });

  it('cannot show a stale save failure once the draft toggle moves', async () => {
    // Review raised the case where `saveFailed` and `publishBlocked` are both
    // true and the failure hides the publish reason. It is unreachable, and this
    // pins WHY: `isDraft` is part of the payload signature, so flipping the
    // toggle moves the signature and retires the recorded failure with it.
    // Drop `isDraft` from the signature and this goes red.
    boardActions.saveClimb.mockRejectedValue(new Error('network down'));
    const { result } = renderHook(() => useCreateClimbScreen({ board: BOARD }));
    await waitFor(() => expect(draftStore.loadDraft).toHaveBeenCalled());

    act(() => result.current.setName('Will fail'));
    await act(async () => {
      await result.current.handleSave();
    });
    expect(result.current.draftStatus).toEqual({
      text: 'mobile.create.autosave.saveFailed',
      tone: 'error',
      announce: true,
    });

    // Switching to publish is a payload change, so the failure does not linger.
    act(() => result.current.setIsDraft(false));
    expect(result.current.draftStatus?.text).not.toBe('mobile.create.autosave.saveFailed');
  });
});

describe('retrying an existing climb save', () => {
  const climbUuid = 'existing-draft';

  async function openDraft(onPublished?: () => void) {
    graphql.climb = {
      uuid: climbUuid,
      name: 'Draft',
      description: '',
      frames: 'p1r12',
      is_draft: true,
      created_at: '2026-01-01T00:00:00.000Z',
      published_at: null,
    };
    const screen = renderHook(() => useCreateClimbScreen({ board: BOARD, editClimbUuid: climbUuid, onPublished }));
    await waitFor(() => expect(screen.result.current.name).toBe('Draft'));
    return screen.result;
  }

  it.each([
    { action: 'draft save', isDraft: true },
    { action: 'publish', isDraft: false },
  ])('retries an unchanged $action with the same receipt ID', async ({ isDraft }) => {
    const result = await openDraft();
    boardActions.updateClimb
      .mockImplementationOnce(async ({ onlineAttempt }) => {
        onlineAttempt?.onStart();
        throw new Error('Update committed but the reply was lost');
      })
      .mockResolvedValueOnce({ uuid: climbUuid, isDraft });
    act(() => {
      result.current.setName('Edited draft');
      result.current.setIsDraft(isDraft);
    });

    await act(() => result.current.handleSave());
    await act(() => result.current.handleSave());

    expect(boardActions.updateClimb).toHaveBeenCalledTimes(2);
    const [first, retry] = boardActions.updateClimb.mock.calls.map(([input]) => input);
    expect(first).toMatchObject({ clientMutationId: expect.any(String), isDraft, onlineAttempt: { retry: false } });
    expect(retry).toMatchObject({
      ...first,
      onlineAttempt: { retry: true, onStart: expect.any(Function) },
    });
    expect(result.current.saveState).toBe('justSaved');
  });

  it('confirms the account edit and retains its receipt when saving the local copy fails', async () => {
    const result = await openDraft();
    boardActions.updateClimb.mockImplementation(async ({ onlineAttempt }) => {
      onlineAttempt?.onStart();
      return { uuid: climbUuid, isDraft: true };
    });
    draftStore.saveDraft.mockRejectedValueOnce(new Error('Failed to store the acknowledged draft'));
    act(() => result.current.setName('Edited draft'));

    await act(() => result.current.handleSave());

    expect(result.current.saveState).toBe('justSaved');
    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.inAccount');
    expect(toast.showToast).toHaveBeenCalledWith('createClimbForm.alerts.localDraftUpdateFailed', 'warning');
    expect(toast.showToast).not.toHaveBeenCalledWith('createClimbForm.alerts.saveFailedFallback', 'error');

    await act(() => result.current.handleSave());

    expect(boardActions.saveClimb).not.toHaveBeenCalled();
    expect(boardActions.updateClimb).toHaveBeenCalledTimes(2);
    const [first, retry] = boardActions.updateClimb.mock.calls.map(([input]) => input);
    expect(retry).toMatchObject({ clientMutationId: first.clientMutationId, onlineAttempt: { retry: true } });
  });

  it('confirms a publish when clearing the obsolete local draft fails', async () => {
    const onPublished = vi.fn();
    const result = await openDraft(onPublished);
    boardActions.updateClimb.mockResolvedValue({ uuid: climbUuid, isDraft: false });
    draftStore.clearDraft.mockRejectedValueOnce(new Error('Could not clear local storage'));
    act(() => result.current.setIsDraft(false));

    await act(() => result.current.handleSave());

    expect(result.current.saveState).toBe('justSaved');
    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.inAccountPublish');
    expect(toast.showToast).toHaveBeenCalledWith('createClimbForm.alerts.localDraftUpdateFailed', 'warning');
    expect(onPublished).toHaveBeenCalledOnce();
  });

  it('keeps newer edits open if the publish succeeds but local storage rejects them', async () => {
    const onPublished = vi.fn();
    const result = await openDraft(onPublished);
    const published = { uuid: climbUuid, isDraft: false, publishedAt: new Date().toISOString() };
    let finishPublish: (response: typeof published) => void = () => {};
    boardActions.updateClimb.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPublish = resolve;
        }),
    );
    draftStore.saveDraft.mockRejectedValueOnce(new Error('Could not save newer edits locally'));

    act(() => result.current.setIsDraft(false));
    let pending: Promise<boolean> | undefined;
    act(() => {
      pending = result.current.handleSave();
    });
    act(() => result.current.setDescription('Newer beta'));
    await act(async () => {
      finishPublish(published);
      await pending;
    });

    expect(onPublished).not.toHaveBeenCalled();
    expect(result.current.description).toBe('Newer beta');
    expect(result.current.draftStatus?.text).toBe('mobile.create.autosave.unsyncedEdits');

    draftStore.saveDraft.mockClear();
    await act(async () => appState.emit('background'));
    expect(draftStore.saveDraft).toHaveBeenCalledExactlyOnceWith(
      'edit:kilter:existing-draft',
      expect.objectContaining({ description: 'Newer beta', savedClimbJson: expect.stringContaining(climbUuid) }),
      null,
    );
    expect(toast.showToast).toHaveBeenCalledWith('createClimbForm.alerts.localDraftUpdateFailed', 'warning');

    boardActions.updateClimb.mockResolvedValueOnce(published);
    await act(() => result.current.handleSave());

    expect(boardActions.saveClimb).not.toHaveBeenCalled();
    expect(boardActions.updateClimb).toHaveBeenLastCalledWith(
      expect.objectContaining({
        uuid: climbUuid,
        description: 'Newer beta',
        onlineAttempt: expect.objectContaining({ retry: false }),
      }),
    );
    expect(onPublished).toHaveBeenCalledOnce();
  });

  it.each(['the payload changes', 'the account changes', 'a save succeeds'] as const)(
    'uses a fresh receipt ID after %s',
    async (reason) => {
      const result = await openDraft();
      const response = { uuid: climbUuid, isDraft: true };
      boardActions.updateClimb.mockResolvedValue(response);
      if (reason !== 'a save succeeds') {
        boardActions.updateClimb.mockRejectedValueOnce(new Error('Update reply was lost'));
      }
      act(() => result.current.setName('Edited draft'));
      await act(() => result.current.handleSave());

      if (reason === 'the payload changes') {
        act(() => result.current.setDescription('New beta'));
      }
      if (reason === 'the account changes') {
        authCredentials.generation += 1;
      }
      await act(() => result.current.handleSave());

      expect(boardActions.updateClimb).toHaveBeenCalledTimes(2);
      const [first, next] = boardActions.updateClimb.mock.calls.map(([input]) => input);
      expect(first.clientMutationId).toEqual(expect.any(String));
      expect(next.clientMutationId).toEqual(expect.any(String));
      expect(next.clientMutationId).not.toBe(first.clientMutationId);
    },
  );
});

describe('Quantum editor delivery', () => {
  const quantum = { boardName: 'quantum' as const, layoutId: 9104, sizeId: 9204, setIds: '1', angle: 35 };

  it('keeps the offline draft locally without trying a server write', async () => {
    onlineManager.setOnline(false);
    const { result } = renderHook(() => useCreateClimbScreen({ board: quantum }));
    await act(async () => {});
    act(() => result.current.setName('Offline Quantum draft'));

    await act(async () => {
      await result.current.handleSave();
    });

    expect(draftStore.saveDraft).toHaveBeenCalledWith(
      'draft-key',
      expect.objectContaining({ name: 'Offline Quantum draft' }),
      null,
    );
    expect(boardActions.saveClimb).not.toHaveBeenCalled();
    expect(boardActions.updateClimb).not.toHaveBeenCalled();
    expect(draftStore.clearDraft).not.toHaveBeenCalled();
  });

  it('keeps the same editor draft after an online publish fails', async () => {
    boardActions.saveClimb.mockRejectedValue(new Error('Connection lost'));
    const { result } = renderHook(() => useCreateClimbScreen({ board: quantum }));
    await act(async () => {});
    act(() => {
      result.current.setName('Keep my Quantum draft');
      result.current.setIsDraft(false);
    });

    await act(async () => {
      await result.current.handleSave();
    });

    expect(boardActions.saveClimb).toHaveBeenCalledWith(
      expect.objectContaining({ editorBoard: quantum, is_draft: false }),
    );
    expect(draftStore.saveDraft).toHaveBeenCalledWith(
      'draft-key',
      expect.objectContaining({ name: 'Keep my Quantum draft' }),
      null,
    );
    expect(draftStore.clearDraft).not.toHaveBeenCalled();
  });
});
