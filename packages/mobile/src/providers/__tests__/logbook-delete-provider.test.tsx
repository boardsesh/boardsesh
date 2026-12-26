// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  scope: 'account:board',
  mutation: vi.fn(),
  toast: vi.fn(),
  track: vi.fn(),
  refreshed: vi.fn(),
  snackbar: null as Record<string, unknown> | null,
}));
vi.mock('../queue-provider', () => ({ useQueueSessionId: () => ({ undoScope: state.scope }) }));
vi.mock('@boardsesh/board-react', () => ({ useDeleteTick: () => ({ mutateAsync: state.mutation }) }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => 'the client' }));
vi.mock('../../lib/climb-videos/video-lists', () => ({ refreshVideoLists: state.refreshed }));
vi.mock('../toast-provider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('../../hooks/use-floating-message-bottom', () => ({ useFloatingMessageBottom: () => 18 }));
vi.mock('../../lib/analytics', () => ({ track: state.track }));
vi.mock('../../lib/haptics', () => ({ hapticSuccess: vi.fn() }));
vi.mock('../../theme/tokens', () => ({ spacing: { 2: 8 } }));
// #6903: a deleted tick leaves the workout's own tick log and the recaps.
const workoutLog = vi.hoisted(() => ({ forgetRun: vi.fn(), forgetRecap: vi.fn() }));
vi.mock('../../lib/workout-run-store', () => ({ forgetWorkoutRunTick: workoutLog.forgetRun }));
vi.mock('../../lib/ended-workout-store', () => ({ forgetEndedWorkoutTick: workoutLog.forgetRecap }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { absoluteFill: {} },
}));
vi.mock('react-native-screens', () => ({
  FullWindowOverlay: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-overlay': true }, children),
}));
vi.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../components/UndoSnackbar', () => ({
  UndoSnackbar: (props: Record<string, unknown>) => {
    state.snackbar = props;
    return createElement('span', null, 'Undo offer');
  },
}));
import {
  LOGBOOK_DELETE_UNDO_MS,
  LogbookDeleteProvider,
  useLogbookDeleteActions,
  usePendingLogbookDeletes,
} from '../logbook-delete-provider';
import { videoLogs } from '../../lib/climb-videos/video-logs';
let actions: ReturnType<typeof useLogbookDeleteActions>;
let hidden: ReadonlySet<string>;
function Route() {
  actions = useLogbookDeleteActions();
  hidden = usePendingLogbookDeletes();
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  state.scope = 'account:board';
  state.mutation.mockReset().mockResolvedValue(true);
  state.toast.mockReset();
  state.track.mockReset();
  state.refreshed.mockReset();
  state.snackbar = null;
  workoutLog.forgetRun.mockReset();
  workoutLog.forgetRecap.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});
describe('persistent logbook delete Undo', () => {
  it("drops a deleted tick from the workout's log once the delete lands, and only then (#6903)", async () => {
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['tick'], method: 'swipe' });
    });
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(workoutLog.forgetRun).toHaveBeenCalledExactlyOnceWith('tick');
    expect(workoutLog.forgetRecap).toHaveBeenCalledExactlyOnceWith('tick', expect.any(Number));

    workoutLog.forgetRun.mockReset();
    workoutLog.forgetRecap.mockReset();
    state.mutation.mockRejectedValueOnce(new Error('offline'));
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['kept'], method: 'swipe' });
    });
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(workoutLog.forgetRun).not.toHaveBeenCalled();
    expect(workoutLog.forgetRecap).not.toHaveBeenCalled();
  });

  it('takes the videos along only for the logs they were told about, and then the lists are old', async () => {
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({
        originScope: 'account:board',
        uuids: ['filmed', 'plain'],
        withVideos: new Set(['filmed']),
        method: 'swipe',
      });
    });
    expect(state.refreshed).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(state.mutation.mock.calls).toEqual([[{ uuid: 'filmed', withVideos: true }], ['plain']]);
    expect(state.refreshed).toHaveBeenCalledWith('the client');
  });

  it('refreshes the video lists once for the lot: after the last one, also when that one fails', async () => {
    const answers: { yes: (value: boolean) => void; no: (error: Error) => void }[] = [];
    state.mutation.mockImplementation(() => new Promise((yes, no) => answers.push({ yes, no })));
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    const deleteLot = async (...uuids: string[]) => {
      act(() => {
        actions.scheduleDelete({ originScope: 'account:board', uuids, method: 'swipe' });
      });
      await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
      return answers.splice(0);
    };
    const [one, two, three] = await deleteLot('one', 'two', 'three');
    await act(async () => one.yes(true));
    await act(async () => two.yes(true));
    expect(state.refreshed).not.toHaveBeenCalled();
    await act(async () => three.no(new Error('offline')));
    expect(state.refreshed).toHaveBeenCalledExactlyOnceWith('the client');
    const [none] = await deleteLot('none');
    await act(async () => none.no(new Error('offline')));
    expect(state.refreshed).toHaveBeenCalledTimes(1);
  });

  it('lets go of the videos on a log once the delete lands, and only then', async () => {
    const onLogs = () => ['one', 'two'].map(videoLogs.logOf);
    videoLogs.learn([
      { id: 'one', state: 'READY', logUuid: 'tick' },
      { id: 'two', state: 'READY', logUuid: 'kept' },
    ]);
    state.mutation.mockImplementation((uuid: string) =>
      uuid === 'kept' ? Promise.reject(new Error('offline')) : Promise.resolve(true),
    );
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['tick', 'kept'], method: 'swipe' });
    });
    expect(onLogs()).toEqual(['tick', 'kept']);
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(onLogs()).toEqual([undefined, 'kept']);
    videoLogs.clear();
  });

  it('hides the entry and Undo cancels before any irreversible request', async () => {
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      expect(actions.scheduleDelete({ originScope: 'account:board', uuids: ['tick'], method: 'swipe' })).toBe(true);
    });
    expect(hidden.has('tick')).toBe(true);
    expect(state.mutation).not.toHaveBeenCalled();
    act(() => {
      (state.snackbar?.onUndo as () => void)();
    });
    expect(hidden.has('tick')).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(state.mutation).not.toHaveBeenCalled();
  });
  it('keeps the deadline after leaving the route or dismissing the visual offer', async () => {
    const screen = render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['tick'], method: 'a11y' });
    });
    act(() => {
      (state.snackbar?.onDismiss as () => void)();
    });
    screen.rerender(<LogbookDeleteProvider>{null}</LogbookDeleteProvider>);
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS - 1));
    expect(state.mutation).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(state.mutation).toHaveBeenCalledExactlyOnceWith('tick');
    expect(state.track).toHaveBeenCalledWith('Logbook Entry Deleted', {
      method: 'a11y',
      viaChooser: false,
      bulk: false,
    });
  });
  it('holds two deletes at once: Undo restores the latest, the first commits on its own deadline', async () => {
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      expect(actions.scheduleDelete({ originScope: 'account:board', uuids: ['first'], method: 'swipe' })).toBe(true);
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    act(() => {
      expect(actions.scheduleDelete({ originScope: 'account:board', uuids: ['second'], method: 'swipe' })).toBe(true);
    });
    expect([...hidden].sort()).toEqual(['first', 'second']);
    act(() => {
      (state.snackbar?.onUndo as () => void)();
    });
    expect([...hidden]).toEqual(['first']);
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(state.mutation).toHaveBeenCalledExactlyOnceWith('first');
    expect(hidden.size).toBe(0);
  });
  it('Delete all: one Undo restores every entry, and an untouched batch commits each one', async () => {
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['one', 'two'], method: 'swipe' });
    });
    expect([...hidden].sort()).toEqual(['one', 'two']);
    expect(state.snackbar?.message).toBe('undoDelete.removedMany');
    act(() => {
      (state.snackbar?.onUndo as () => void)();
    });
    expect(hidden.size).toBe(0);
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(state.mutation).not.toHaveBeenCalled();

    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['one', 'two'], method: 'swipe' });
    });
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(state.mutation.mock.calls.map(([uuid]) => uuid).sort()).toEqual(['one', 'two']);
    expect(state.track).toHaveBeenCalledWith('Logbook Entry Deleted', {
      method: 'swipe',
      viaChooser: false,
      bulk: true,
    });
  });
  it('cancels pending deletion on scope change and reports that the entry was kept', async () => {
    const screen = render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['tick'], method: 'swipe' });
    });
    state.scope = 'other-account:other-board';
    screen.rerender(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    expect(hidden.has('tick')).toBe(false);
    expect(state.toast).toHaveBeenCalledWith('undoDelete.cancelled', 'info');
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(state.mutation).not.toHaveBeenCalled();
  });
  it('rejects confirmation from an account or board that changed before scheduling', () => {
    state.scope = 'new-scope';
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      expect(actions.scheduleDelete({ originScope: 'old-scope', uuids: ['tick'], method: 'swipe' })).toBe(false);
    });
    expect(hidden.size).toBe(0);
    expect(state.mutation).not.toHaveBeenCalled();
    expect(state.toast).toHaveBeenCalledWith('undoDelete.cancelled', 'info');
  });
  it('restores a failed entry and sends one error toast', async () => {
    state.mutation.mockRejectedValueOnce(new Error('offline'));
    render(
      <LogbookDeleteProvider>
        <Route />
      </LogbookDeleteProvider>,
    );
    act(() => {
      actions.scheduleDelete({ originScope: 'account:board', uuids: ['tick'], method: 'swipe' });
    });
    await act(() => vi.advanceTimersByTimeAsync(LOGBOOK_DELETE_UNDO_MS));
    expect(hidden.has('tick')).toBe(false);
    expect(state.toast).toHaveBeenCalledExactlyOnceWith('mobile.logbook.deleteError', 'error');
    expect(state.track).not.toHaveBeenCalled();
  });
});
