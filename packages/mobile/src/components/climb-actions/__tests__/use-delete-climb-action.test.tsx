// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const ctrl = vi.hoisted(() => ({
  offline: false,
  pendingTick: false,
  hasQueuedTickForClimb: vi.fn(async (_climbUuid: string) => false),
  confirmed: true,
  confirm: vi.fn(async (_options: unknown) => true),
  showToast: vi.fn(),
  mutateAsync: vi.fn(async (_variables: unknown): Promise<boolean> => true),
  deleteDraft: vi.fn(async (_variables: unknown): Promise<{ deleted: boolean }> => ({ deleted: true })),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/graphql/hooks/use-delete-climb', () => ({
  useDeleteClimb: () => ({ mutateAsync: ctrl.mutateAsync }),
}));
vi.mock('../../../lib/graphql/hooks/use-delete-draft-climb', () => ({
  useDeleteDraftClimb: () => ({ mutateAsync: ctrl.deleteDraft }),
}));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: ctrl.offline }),
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => ctrl.confirm }));
vi.mock('../../../offline/pending-tick', () => ({ hasQueuedTickForClimb: ctrl.hasQueuedTickForClimb }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: ctrl.showToast }) }));

import { useDeleteClimbAction } from '../use-delete-climb-action';

const climb = { uuid: 'climb-1' };

function codedError(code: string) {
  return Object.assign(new Error('refused'), { extensions: { code } });
}

beforeEach(() => {
  ctrl.offline = false;
  ctrl.pendingTick = false;
  ctrl.hasQueuedTickForClimb.mockReset();
  ctrl.hasQueuedTickForClimb.mockImplementation(async () => ctrl.pendingTick);
  ctrl.confirm.mockReset();
  ctrl.confirm.mockImplementation(async () => ctrl.confirmed);
  ctrl.confirmed = true;
  ctrl.showToast.mockReset();
  ctrl.mutateAsync.mockReset();
  ctrl.mutateAsync.mockImplementation(async () => true);
  ctrl.deleteDraft.mockReset();
  ctrl.deleteDraft.mockImplementation(async () => ({ deleted: true }));
});

describe('useDeleteClimbAction on a draft', () => {
  const draft = { uuid: 'draft-1', is_draft: true };

  it('asks in draft words, takes the draft delete and says so', async () => {
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(draft, 'kilter', onDeleted));

    expect(ctrl.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'mobile.climbActions.deleteDraft.title', destructive: true }),
    );
    expect(ctrl.deleteDraft).toHaveBeenCalledExactlyOnceWith({ uuid: 'draft-1', boardType: 'kilter' });
    expect(ctrl.mutateAsync).not.toHaveBeenCalled();
    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteDraft.success', 'success');
    expect(onDeleted).toHaveBeenCalledOnce();
  });

  it('keeps the draft when the climber cancels', async () => {
    ctrl.confirmed = false;
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(draft, 'kilter'));

    expect(ctrl.deleteDraft).not.toHaveBeenCalled();
  });

  it('refuses offline in draft words', async () => {
    ctrl.offline = true;
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(draft, 'kilter'));

    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteDraft.offline', 'error');
    expect(ctrl.confirm).not.toHaveBeenCalled();
  });

  it('says it failed and keeps the surface open when the delete fails', async () => {
    ctrl.deleteDraft.mockRejectedValueOnce(new Error('network'));
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(draft, 'kilter', onDeleted));

    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteDraft.error', 'error');
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('says why when the draft was public once, so it stays', async () => {
    ctrl.deleteDraft.mockRejectedValueOnce(
      Object.assign(new Error('This climb was public, so it stays'), {
        response: { errors: [{ message: 'x', extensions: { code: 'CLIMB_WAS_PUBLISHED' } }] },
      }),
    );
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(draft, 'kilter', onDeleted));

    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteDraft.wasPublished', 'error');
    expect(ctrl.showToast).not.toHaveBeenCalledWith('mobile.climbActions.deleteDraft.error', 'error');
    expect(onDeleted).not.toHaveBeenCalled();
  });
});

describe('useDeleteClimbAction (#5960)', () => {
  it('refuses offline with its own line, before any confirm or request', async () => {
    ctrl.offline = true;
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray', onDeleted));

    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteClimb.offline', 'error');
    expect(ctrl.confirm).not.toHaveBeenCalled();
    expect(ctrl.mutateAsync).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('refuses while this phone has a send on the climb waiting to sync, before any confirm or request', async () => {
    ctrl.pendingTick = true;
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray', onDeleted));

    expect(ctrl.hasQueuedTickForClimb).toHaveBeenCalledWith('climb-1');
    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteClimb.pendingTick', 'error');
    expect(ctrl.confirm).not.toHaveBeenCalled();
    expect(ctrl.mutateAsync).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('asks first, as a destructive confirm, and sends nothing when the setter keeps it', async () => {
    ctrl.confirmed = false;
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray', onDeleted));

    expect(ctrl.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'mobile.climbActions.deleteClimb.title', destructive: true }),
    );
    expect(ctrl.mutateAsync).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('deletes on confirm, says so, then runs the after-delete callback', async () => {
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray', onDeleted));

    expect(ctrl.mutateAsync).toHaveBeenCalledWith({ uuid: 'climb-1', boardType: 'spray' });
    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteClimb.success', 'success');
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['CLIMB_HAS_TICKS', 'mobile.climbActions.deleteClimb.hasTicks'],
    ['CLIMB_NOT_FOUND', 'mobile.climbActions.deleteClimb.notFound'],
    ['CLIMB_DELETE_NOT_ALLOWED', 'mobile.climbActions.deleteClimb.notAllowed'],
    ['SPRAY_WALL_ARCHIVED', 'mobile.climbActions.deleteClimb.archived'],
    ['INTERNAL_SERVER_ERROR', 'mobile.climbActions.deleteClimb.error'],
  ])('answers %s with %s and keeps the drawer open', async (code, message) => {
    ctrl.mutateAsync.mockRejectedValueOnce(codedError(code));
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray', onDeleted));

    expect(ctrl.showToast).toHaveBeenCalledWith(message, 'error');
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('reads the code off a raw GraphQL response error too', async () => {
    ctrl.mutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('refused'), {
        response: { errors: [{ message: 'x', extensions: { code: 'CLIMB_HAS_TICKS' } }] },
      }),
    );
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray'));

    expect(ctrl.showToast).toHaveBeenCalledWith('mobile.climbActions.deleteClimb.hasTicks', 'error');
  });

  it('ignores a second tap while the first is still asking', async () => {
    let answer!: (value: boolean) => void;
    ctrl.confirm.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const { result } = renderHook(() => useDeleteClimbAction());

    let first!: Promise<void>;
    await act(async () => {
      first = result.current(climb, 'spray');
      await result.current(climb, 'spray');
    });
    await act(async () => {
      answer(true);
      await first;
    });

    expect(ctrl.confirm).toHaveBeenCalledTimes(1);
    expect(ctrl.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('lets the same climb ask again once its dialog was cancelled', async () => {
    ctrl.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { result } = renderHook(() => useDeleteClimbAction());

    await act(() => result.current(climb, 'spray'));
    expect(ctrl.mutateAsync).not.toHaveBeenCalled();
    await act(() => result.current(climb, 'spray'));

    expect(ctrl.confirm).toHaveBeenCalledTimes(2);
    expect(ctrl.mutateAsync).toHaveBeenCalledExactlyOnceWith({ uuid: 'climb-1', boardType: 'spray' });
  });

  it('asks again for a different climb while the first is still asking', async () => {
    const answers: ((value: boolean) => void)[] = [];
    ctrl.confirm.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answers.push(resolve);
        }),
    );
    const { result } = renderHook(() => useDeleteClimbAction());

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = result.current(climb, 'spray');
      second = result.current({ uuid: 'climb-2' }, 'spray');
      await result.current(climb, 'spray');
    });
    await act(async () => {
      answers.forEach((answer) => answer(true));
      await Promise.all([first, second]);
    });

    expect(ctrl.confirm).toHaveBeenCalledTimes(2);
    expect(ctrl.mutateAsync.mock.calls.map(([variables]) => variables)).toEqual([
      { uuid: 'climb-1', boardType: 'spray' },
      { uuid: 'climb-2', boardType: 'spray' },
    ]);
  });

  it('finishes, says so and closes the player even after the player unmounts', async () => {
    let answer!: (value: boolean) => void;
    ctrl.confirm.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const onDeleted = vi.fn();
    const { result, unmount } = renderHook(() => useDeleteClimbAction());

    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current(climb, 'spray', onDeleted);
    });
    unmount();
    await act(async () => {
      answer(true);
      await pending;
    });

    expect(ctrl.mutateAsync).toHaveBeenCalledOnce();
    expect(ctrl.showToast).toHaveBeenCalledExactlyOnceWith('mobile.climbActions.deleteClimb.success', 'success');
    // As before #7547: the flow's follow-up runs whether or not the caller is mounted.
    expect(onDeleted).toHaveBeenCalledOnce();
  });
});
