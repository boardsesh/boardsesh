// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sprayWallRemovalGeneration, unregisterSprayWall } from '../../../lib/spray/spray-wall-registry';
import type { PreparedSprayHoldDraft, SprayHoldMaintenanceTransport } from '../../../lib/spray/spray-hold-maintenance';

const requests = vi.hoisted(() => ({
  prepare: vi.fn(),
  publish: vi.fn(),
  invalidate: vi.fn(),
  fetchRender: vi.fn(),
  register: vi.fn(),
  discardLeftover: vi.fn(),
  fetchWall: vi.fn(),
  fetchArchive: vi.fn(),
  askUsage: vi.fn(),
  graphql: vi.fn(),
}));
const refreshClimbs = vi.hoisted(() => vi.fn(async (_queryClient: unknown, _layoutId: number) => undefined));
vi.mock('../../../lib/spray/refresh-published-spray-climbs', () => ({ refreshPublishedSprayClimbs: refreshClimbs }));
const queryClient = vi.hoisted(() => ({ invalidateQueries: vi.fn() }));
const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn(), canGoBack: vi.fn() }));
const navigation = vi.hoisted(() => ({ dispatch: vi.fn() }));
const guard = vi.hoisted(() => ({
  enabled: false,
  callback: null as ((event: { data: { action: { type: string } }; repeat: () => void }) => void) | null,
  confirm: null as (() => void) | null,
  ask: vi.fn(),
}));
type EditorProps = {
  wallUuid: string;
  layoutId: number;
  versionId: string;
  versionNumber: number;
  onCommitted: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onHandoverChange: (handingOver: boolean) => void;
  confirmHoldRemoval?: (holdIds: readonly number[]) => Promise<boolean>;
  onPersistenceReady: (
    persistence: {
      flush: () => Promise<void>;
      recoveryPending?: boolean;
      runCommit?: <Result>(operation: () => Promise<Result>) => Promise<Result>;
    } | null,
  ) => void;
  initialMode?: 'add';
  hostPaused?: boolean;
  primaryLabel: string;
};
const editor = vi.hoisted(() => ({ current: null as EditorProps | null }));

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
}));
vi.mock('expo-router', () => ({
  useRouter: () => router,
  useNavigation: () => navigation,
  unstable_useIsNavigating: () => false,
  usePreventRemove: (enabled: boolean, callback: NonNullable<typeof guard.callback>) => {
    guard.enabled = enabled;
    guard.callback = callback;
  },
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => queryClient }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@boardsesh/graphql/operations/spray-walls', () => ({
  CREATE_SPRAY_WALL_VERSION: 'createVersion',
  PUBLISH_SPRAY_WALL_VERSION: 'publishVersion',
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: requests.graphql }) }));
vi.mock('../../../lib/spray/use-create-spray-wall', () => ({
  fetchSprayWallVersions: requests.fetchWall,
  mySprayWallsQueryKey: ['mySprayWalls'],
  sprayWallWithVersionsQueryKey: (wallUuid: string) => ['sprayWallWithVersions', wallUuid],
  useDiscardSprayWallVersion: () => ({ mutateAsync: requests.discardLeftover, isPending: false }),
}));
vi.mock('../../../lib/spray/spray-wall-loader', () => ({
  invalidateSprayWallRenderData: requests.invalidate,
  fetchSprayWallRenderData: requests.fetchRender,
  registerRenderData: requests.register,
  fetchSprayWallArchive: requests.fetchArchive,
}));
vi.mock('../../../lib/spray/spray-hold-usage', () => ({ askBeforeRemovingUsedHolds: requests.askUsage }));
vi.mock('../../../lib/spray/spray-hold-maintenance', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../lib/spray/spray-hold-maintenance')>();
  return { ...original, prepareSprayHoldDraft: requests.prepare, publishSprayHoldDraft: requests.publish };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#000' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16, 6: 24 } }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', {}, children),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('i', { 'data-testid': 'spinner' }),
}));
vi.mock('../../outline-editor/SprayHoldEditorScreen', () => ({
  SprayHoldEditorScreen: (props: EditorProps) => {
    editor.current = props;
    return createElement('button', { onClick: props.onCommitted, 'data-testid': 'editor' }, 'commit holds');
  },
  confirmDiscardSprayEdits: (dirty: boolean, action: () => void) => {
    if (!dirty) {
      action();
      return;
    }
    guard.ask();
    guard.confirm = action;
  },
}));

const { SprayWallHoldsScreen } = await import('../SprayWallHoldsScreen');
const { BIND_STAGE_DEADLINE_MS } = await import('../../../lib/spray/post-publish-bind');
const draft: PreparedSprayHoldDraft = {
  wallUuid: 'wall-1',
  layoutId: 42,
  versionId: 'draft-2',
  versionNumber: 2,
  viewerCanEdit: true,
};
const publishedRender = { wall: { uuid: 'wall-1' }, versionNumber: 2 };

function editorProps(): EditorProps {
  if (!editor.current) {
    throw new Error('editor not mounted');
  }
  return editor.current;
}

function tryRemove() {
  const action = { type: 'GO_BACK' };
  if (guard.enabled) {
    guard.callback?.({ data: { action }, repeat: () => navigation.dispatch(action) });
  } else {
    navigation.dispatch(action);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  requests.graphql.mockReset().mockResolvedValue({ publishSprayWallVersion: { id: 'draft-2', status: 'PUBLISHED' } });
  requests.prepare.mockReset().mockResolvedValue(draft);
  requests.publish.mockReset().mockResolvedValue(undefined);
  requests.invalidate.mockReset().mockResolvedValue(undefined);
  requests.fetchRender.mockReset().mockResolvedValue(publishedRender);
  requests.register.mockReset().mockReturnValue(true);
  requests.discardLeftover.mockReset().mockResolvedValue(true);
  queryClient.invalidateQueries.mockResolvedValue(undefined);
  refreshClimbs.mockClear();
  router.canGoBack.mockReturnValue(true);
  guard.enabled = false;
  guard.callback = null;
  guard.confirm = null;
  editor.current = null;
});

describe('SprayWallHoldsScreen', () => {
  it('forwards the maintenance marker in the actual publish request', async () => {
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    // The resumed editor can publish without changing any more holds.
    fireEvent.click(screen.getByTestId('editor'));
    await waitFor(() => expect(requests.publish).toHaveBeenCalledTimes(1));
    const transport = requests.publish.mock.calls[0][1] as SprayHoldMaintenanceTransport;
    await transport.publishDraft({ versionId: 'draft-2', preserveClimbLinks: true });
    expect(requests.graphql).toHaveBeenCalledExactlyOnceWith('publishVersion', {
      input: { versionId: 'draft-2', preserveClimbLinks: true },
    });
  });

  it('opens Add mode from the climb editor and labels the return action', async () => {
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1', entry: 'climb-editor' }));
    await screen.findByTestId('editor');
    expect(editorProps().initialMode).toBe('add');
    expect(editorProps().primaryLabel).toBe('sprayMaintenance.publishAndReturn');
  });

  it('waits for the local checkpoint before leaving, without a discard prompt', async () => {
    let finishWrite: (() => void) | undefined;
    const flush = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
        }),
    );
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    act(() => {
      editorProps().onPersistenceReady({ flush });
      editorProps().onDirtyChange(true);
    });
    act(() => tryRemove());
    expect(flush).toHaveBeenCalledTimes(1);
    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(guard.ask).not.toHaveBeenCalled();
    await act(async () => finishWrite?.());
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  });

  it('allows leaving a blocked recovery while keeping its original record untouched', async () => {
    const flush = vi.fn().mockRejectedValue(new Error('recovery not loaded'));
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    act(() => {
      editorProps().onPersistenceReady({ flush, recoveryPending: true });
      editorProps().onDirtyChange(true);
    });
    await act(async () => tryRemove());
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
    expect(flush).not.toHaveBeenCalled();
    expect(guard.ask).not.toHaveBeenCalled();
  });

  it('offers confirmed leaving if the local checkpoint fails', async () => {
    const flush = vi.fn().mockRejectedValue(new Error('storage full'));
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    act(() => {
      editorProps().onPersistenceReady({ flush });
      editorProps().onDirtyChange(true);
    });
    await act(async () => tryRemove());
    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(guard.ask).toHaveBeenCalledTimes(1);
    act(() => editorProps().onHandoverChange(true));
    act(() => guard.confirm?.());
    expect(navigation.dispatch).not.toHaveBeenCalled();
    act(() => editorProps().onHandoverChange(false));
    act(() => guard.confirm?.());
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  });

  it('awaits the durable clear when Undo has made the editor clean', async () => {
    let finishClear: (() => void) | undefined;
    const flush = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishClear = resolve;
        }),
    );
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    act(() => {
      editorProps().onPersistenceReady({ flush });
      editorProps().onDirtyChange(true);
    });
    act(() => editorProps().onDirtyChange(false));
    expect(guard.enabled).toBe(true);
    act(tryRemove);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(navigation.dispatch).not.toHaveBeenCalled();
    await act(async () => finishClear?.());
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  });

  it('preserves coded backend guidance for a wall version limit', async () => {
    const guidance = 'This wall has reached its version limit.';
    requests.prepare.mockRejectedValueOnce({
      response: { errors: [{ message: guidance, extensions: { code: 'SPRAY_WALL_VERSION_LIMIT_REACHED' } }] },
    });
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByText(guidance);
    expect(screen.queryByText('sprayMaintenance.temporarilyUnavailable')).toBeNull();
    expect(requests.publish).not.toHaveBeenCalled();
  });

  it.each([{ code: 'GRAPHQL_VALIDATION_FAILED' }, undefined])(
    'uses friendly copy for an older backend schema and can retry after it catches up (%j)',
    async (extensions) => {
      const schemaMessage = 'Field "sourceVersionId" is not defined by type "CreateSprayWallVersionInput".';
      requests.prepare.mockRejectedValueOnce({
        response: { errors: [{ message: schemaMessage, extensions }] },
      });
      render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
      await screen.findByText('sprayMaintenance.temporarilyUnavailable');
      expect(screen.queryByText(schemaMessage)).toBeNull();
      fireEvent.click(screen.getByText('sprayMaintenance.retry'));
      await screen.findByTestId('editor');
      expect(requests.prepare).toHaveBeenCalledTimes(2);
      expect(requests.publish).not.toHaveBeenCalled();
    },
  );

  it('opens the fresh prepared draft and keeps the route wall fixed across param updates', async () => {
    const { rerender } = render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    expect(editorProps()).toMatchObject(draft);
    rerender(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-2' }));
    expect(editorProps()).toMatchObject(draft);
    expect(requests.prepare).toHaveBeenCalledTimes(1);
    expect(requests.prepare.mock.calls[0][0]).toBe('wall-1');
  });

  // A live wall's holds stay editable; the editor asks before a save takes off
  // holds that climbs may use, for this route's wall.
  it('hands the editor the "Remove a hold that climbs use?" check for its wall', async () => {
    requests.askUsage.mockResolvedValueOnce(false);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    await expect(editorProps().confirmHoldRemoval?.([4, 7])).resolves.toBe(false);
    expect(requests.askUsage).toHaveBeenCalledExactlyOnceWith('wall-1', [4, 7], expect.any(Function));
  });

  it('tracks host publication and its retry while keeping the same paused editor mounted', async () => {
    let finishPublish: (() => void) | undefined;
    requests.publish.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPublish = resolve;
        }),
    );
    const commits = vi.fn();
    const runCommit = async <Result,>(operation: () => Promise<Result>) => {
      commits();
      return operation();
    };
    const rendered = render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    const original = screen.getByTestId('editor');
    act(() => editorProps().onPersistenceReady({ flush: async () => undefined, runCommit }));
    fireEvent.click(original);
    await screen.findByText('sprayMaintenance.publishFailed');
    expect(screen.getByTestId('editor')).toBe(original);
    expect(editorProps().hostPaused).toBe(true);
    fireEvent.click(screen.getByText('sprayMaintenance.retry'));
    await waitFor(() => expect(requests.publish).toHaveBeenCalledTimes(2));
    expect(commits).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('editor')).toBe(original);
    rendered.unmount();
    await act(async () => finishPublish?.());
    expect(router.back).not.toHaveBeenCalled();
  });

  it('publishes after save, awaits a renderable published wall, then returns', async () => {
    let resolveRefresh: (result: typeof publishedRender) => void = () => {};
    requests.fetchRender.mockReturnValue(
      new Promise<typeof publishedRender>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByTestId('editor'));
    await waitFor(() => expect(requests.fetchRender).toHaveBeenCalledTimes(1));
    expect(requests.publish).toHaveBeenCalledTimes(1);
    expect(guard.enabled).toBe(true);
    expect(router.back).not.toHaveBeenCalled();
    await act(async () => resolveRefresh(publishedRender));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    // The generation is noted before the fetch and handed to both, so the
    // owner's wall registers as editable by the owner who just published it.
    const [, , fetchedUnder] = requests.fetchRender.mock.calls[0] as unknown[];
    expect(typeof fetchedUnder).toBe('number');
    expect(requests.register).toHaveBeenCalledWith(42, publishedRender, undefined, fetchedUnder, expect.any(Number));
    expect(guard.enabled).toBe(false);
  });

  it('keeps a removed wall unavailable when its published refresh finishes late', async () => {
    let resolveRefresh: ((result: typeof publishedRender) => void) | undefined;
    requests.fetchRender.mockReturnValue(
      new Promise<typeof publishedRender>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    requests.register.mockImplementation(
      (layoutId: number, _payload: unknown, _look: unknown, _viewer: unknown, removalGeneration: number) =>
        removalGeneration === sprayWallRemovalGeneration(layoutId),
    );
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    const startedUnder = sprayWallRemovalGeneration(42);
    fireEvent.click(await screen.findByTestId('editor'));
    await waitFor(() => expect(requests.fetchRender).toHaveBeenCalledTimes(1));
    unregisterSprayWall(42);

    await act(async () => resolveRefresh?.(publishedRender));

    await screen.findByText('sprayMaintenance.refreshFailed');
    expect(requests.register.mock.calls[0][4]).toBe(startedUnder);
    expect(router.back).not.toHaveBeenCalled();
    expect(requests.publish).toHaveBeenCalledTimes(1);
  });

  it('retries a failed publish without losing the saved draft or saving again', async () => {
    requests.publish.mockRejectedValueOnce(new Error('publish failed')).mockResolvedValueOnce(undefined);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByTestId('editor'));
    await screen.findByText('sprayMaintenance.publishFailed');
    expect(editorProps().hostPaused).toBe(true);
    fireEvent.click(screen.getByText('sprayMaintenance.retry'));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(requests.publish).toHaveBeenCalledTimes(2);
    expect(requests.publish.mock.calls.every(([prepared]) => prepared === draft)).toBe(true);
  });

  it.each([null, { wall: { uuid: 'wall-2' }, versionNumber: 2 }, { wall: { uuid: 'wall-1' }, versionNumber: 1 }])(
    'keeps a failed published refresh retry separate from publication',
    async (renderResponse) => {
      requests.fetchRender.mockResolvedValueOnce(renderResponse).mockResolvedValueOnce(publishedRender);
      render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
      fireEvent.click(await screen.findByTestId('editor'));
      await screen.findByText('sprayMaintenance.refreshFailed');
      fireEvent.click(screen.getByText('sprayMaintenance.retry'));
      await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
      expect(requests.publish).toHaveBeenCalledTimes(1);
      expect(requests.fetchRender).toHaveBeenCalledTimes(2);
    },
  );

  it('fails into Retry when the published refresh never settles', async () => {
    // Both awaits can sit on a refetch paused offline, and the leave guard holds
    // every way out while they do — so the ceiling is the only exit.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      requests.fetchRender.mockReturnValueOnce(new Promise<never>(() => {}));
      render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
      fireEvent.click(await screen.findByTestId('editor'));
      await waitFor(() => expect(requests.fetchRender).toHaveBeenCalledTimes(1));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(BIND_STAGE_DEADLINE_MS);
      });
      await screen.findByText('sprayMaintenance.refreshFailed');
      expect(router.back).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText('sprayMaintenance.retry'));
      await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
      expect(requests.publish).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes downloaded integrity and the visible climb list after publishing', async () => {
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByTestId('editor'));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(requests.publish).toHaveBeenCalledTimes(1);
    expect(refreshClimbs).toHaveBeenCalledExactlyOnceWith(queryClient, draft.layoutId);
  });

  it('stays on the refresh error when the payload cannot render', async () => {
    requests.register.mockReturnValue(false);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByTestId('editor'));
    await screen.findByText('sprayMaintenance.refreshFailed');
    expect(router.back).not.toHaveBeenCalled();
    expect(requests.publish).toHaveBeenCalledTimes(1);
  });

  it.each(['fetch failed', 'render unavailable'])(
    'retries %s after publication without publishing again',
    async (refreshFailure) => {
      if (refreshFailure === 'fetch failed') {
        requests.fetchRender.mockRejectedValueOnce(new Error('offline'));
      } else {
        requests.register.mockReturnValueOnce(false);
      }
      render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
      fireEvent.click(await screen.findByTestId('editor'));
      await screen.findByText('sprayMaintenance.refreshFailed');
      expect(router.back).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('sprayMaintenance.retry'));
      await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
      expect(requests.fetchRender).toHaveBeenCalledTimes(2);
      expect(requests.publish).toHaveBeenCalledTimes(1);
    },
  );

  it('guards dirty native removal and rechecks handover after confirmation', async () => {
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    act(() => editorProps().onDirtyChange(true));
    expect(guard.enabled).toBe(true);
    act(tryRemove);
    expect(guard.ask).toHaveBeenCalledTimes(1);
    expect(navigation.dispatch).not.toHaveBeenCalled();
    act(() => editorProps().onHandoverChange(true));
    act(() => guard.confirm?.());
    expect(navigation.dispatch).not.toHaveBeenCalled();
    act(() => editorProps().onHandoverChange(false));
    act(() => guard.confirm?.());
    expect(navigation.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'GO_BACK' });
  });

  it('asks again if a confirmed removal leaves the dirty editor mounted', async () => {
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByTestId('editor');
    act(() => editorProps().onDirtyChange(true));
    act(tryRemove);
    act(() => guard.confirm?.());
    expect(navigation.dispatch).toHaveBeenCalledOnce();
    expect(guard.ask).toHaveBeenCalledOnce();
    expect(guard.enabled).toBe(true);
    act(tryRemove);
    expect(guard.ask).toHaveBeenCalledTimes(2);
    expect(navigation.dispatch).toHaveBeenCalledOnce();
  });

  it('blocks removal during preparation and publication without asking', async () => {
    let resolvePreparation: (result: PreparedSprayHoldDraft) => void = () => {};
    requests.prepare.mockReturnValue(
      new Promise<PreparedSprayHoldDraft>((resolve) => {
        resolvePreparation = resolve;
      }),
    );
    requests.publish.mockReturnValue(new Promise<void>(() => {}));
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    act(tryRemove);
    expect(guard.ask).not.toHaveBeenCalled();
    expect(navigation.dispatch).not.toHaveBeenCalled();
    await act(async () => resolvePreparation(draft));
    fireEvent.click(await screen.findByTestId('editor'));
    act(tryRemove);
    expect(guard.ask).not.toHaveBeenCalled();
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  it('retries a failed fresh read and can leave without deleting the draft', async () => {
    requests.prepare.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(draft);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByText('sprayMaintenance.loadFailed');
    expect(guard.enabled).toBe(false);
    fireEvent.click(screen.getByText('sprayMaintenance.retry'));
    await screen.findByTestId('editor');
    expect(requests.prepare).toHaveBeenCalledTimes(2);
    act(tryRemove);
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
    expect(requests.publish).not.toHaveBeenCalled();
  });

  it('returns deep links without a previous screen to the board picker', async () => {
    router.canGoBack.mockReturnValue(false);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByTestId('editor'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/boards'));
    expect(router.back).not.toHaveBeenCalled();
  });

  // A deep link or a sheet that rendered before the archive must not reach the
  // editor: the screen says why and offers only the way back.
  it('explains an archived wall and offers no retry', async () => {
    const { SprayHoldMaintenanceError } = await import('../../../lib/spray/spray-hold-maintenance');
    requests.prepare.mockRejectedValueOnce(new SprayHoldMaintenanceError('archived'));
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByText('sprayWallErrors.archived');
    expect(screen.queryByTestId('editor')).toBeNull();
    expect(screen.queryByText('sprayMaintenance.retry')).toBeNull();
    fireEvent.click(screen.getByText('sprayWizard.back'));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  // Archived while the editor was open: the Publish is refused, and the screen
  // says so in the climber's words with no retry.
  it('explains a publish refused because the wall was archived', async () => {
    requests.publish.mockRejectedValueOnce({
      response: { errors: [{ message: 'Archived.', extensions: { code: 'SPRAY_WALL_ARCHIVED' } }] },
    });
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByTestId('editor'));
    await screen.findByText('sprayWallErrors.archived');
    expect(screen.queryByText('Archived.')).toBeNull();
    expect(screen.queryByText('sprayMaintenance.retry')).toBeNull();
  });

  // The retired in-place reset could leave a new-photo draft on a live wall.
  // Discarding it keeps the wall and its climbs, and the editor then opens.
  it('discards an unfinished photo from the old reset, then opens the editor', async () => {
    const { SprayHoldMaintenanceError } = await import('../../../lib/spray/spray-hold-maintenance');
    requests.prepare
      .mockRejectedValueOnce(new SprayHoldMaintenanceError('leftoverPhotoDraft', 'draft-9'))
      .mockResolvedValueOnce(draft);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByText('sprayMaintenance.leftoverPhoto');
    fireEvent.click(screen.getByText('sprayMaintenance.discardLeftover'));
    await screen.findByTestId('editor');
    expect(requests.discardLeftover).toHaveBeenCalledExactlyOnceWith('draft-9');
    expect(requests.prepare).toHaveBeenCalledTimes(2);
  });

  it('keeps the discard offer up when the discard fails', async () => {
    const { SprayHoldMaintenanceError } = await import('../../../lib/spray/spray-hold-maintenance');
    requests.prepare.mockRejectedValueOnce(new SprayHoldMaintenanceError('leftoverPhotoDraft', 'draft-9'));
    requests.discardLeftover.mockRejectedValueOnce(new Error('offline'));
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    fireEvent.click(await screen.findByText('sprayMaintenance.discardLeftover'));
    await screen.findByText('sprayMaintenance.discardLeftoverFailed');
    expect(screen.getByText('sprayMaintenance.discardLeftover')).toBeTruthy();
    expect(requests.prepare).toHaveBeenCalledTimes(1);
  });

  // Fail-soft, like every other reader of the archive query: an archive state
  // that cannot be read reads as live, and the gate goes on to the wall itself.
  it.each([
    [null, 'sprayMaintenance.nothingPublished'],
    [{ archivedAt: '2026-10-01T09:00:00.000Z', replacedByWallUuid: null }, 'sprayWallErrors.archived'],
  ])('reads the archive state fresh and fails soft (%o)', async (archive, copy) => {
    const original = await vi.importActual<typeof import('../../../lib/spray/spray-hold-maintenance')>(
      '../../../lib/spray/spray-hold-maintenance',
    );
    requests.prepare.mockImplementation(original.prepareSprayHoldDraft);
    requests.fetchWall.mockResolvedValue({
      uuid: 'wall-1',
      layoutId: 42,
      viewerCanEdit: true,
      currentVersion: null,
      versions: [],
    });
    requests.fetchArchive.mockResolvedValue(archive);
    render(createElement(SprayWallHoldsScreen, { wallUuid: 'wall-1' }));
    await screen.findByText(copy);
    expect(screen.queryByText('sprayMaintenance.unavailable')).toBeNull();
    expect(requests.fetchArchive).toHaveBeenCalledWith('wall-1', { force: true });
  });
});
