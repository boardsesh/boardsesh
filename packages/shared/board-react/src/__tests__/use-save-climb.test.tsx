import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { GraphQLOperationError } from '@boardsesh/graphql-client';
import { useSaveClimb, useUpdateClimb } from '../use-save-climb';
import type { ExecuteWs } from '../adapter';
import type { SaveClimbOptions } from '../climb-helpers';
import { createWrapper } from './test-helpers';

function climbOptions(): SaveClimbOptions {
  return {
    layout_id: 1,
    name: 'Test Climb',
    description: 'desc',
    is_draft: true,
    frames: 'p1234r12',
    frames_count: 1,
    frames_pace: 0,
    angle: 40,
  };
}

// First-element (root) of every queryKey passed to invalidateQueries.
function invalidatedRoots(calls: unknown[][]): unknown[] {
  return calls.map((call) => (call[0] as { queryKey?: unknown[] } | undefined)?.queryKey?.[0]);
}

describe('useSaveClimb (shared)', () => {
  it('rejects with "Authentication required to create climbs" when unauthenticated', async () => {
    const saveClimbOffline = vi.fn();
    const { wrapper } = createWrapper({ isAuthenticated: false, saveClimbOffline });
    const { result } = renderHook(() => useSaveClimb('kilter'), { wrapper });

    await act(async () => {
      result.current.mutate(climbOptions());
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Authentication required to create climbs');
    expect(saveClimbOffline).not.toHaveBeenCalled();
  });

  it('rejects with "No board selected" when boardName is null', async () => {
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useSaveClimb(null), { wrapper });

    await act(async () => {
      result.current.mutate(climbOptions());
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('No board selected');
  });

  it('returns the SaveClimbResponse on success', async () => {
    const executeWs = vi.fn().mockResolvedValue({ saveClimb: { uuid: 'new-uuid' } });
    const { wrapper } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs });

    const { result } = renderHook(() => useSaveClimb('kilter'), { wrapper });

    await act(async () => {
      result.current.mutate(climbOptions());
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ uuid: 'new-uuid' });
  });

  it.each(['kilter', null] as const)(
    'uses the explicit Quantum editor scope with active board %s',
    async (activeBoard) => {
      const executeWs = vi.fn().mockResolvedValue({ saveClimb: { uuid: 'quantum-climb' } });
      const afterClimbWrite = vi.fn();
      const { wrapper } = createWrapper({ executeWs, afterClimbWrite });
      const { result } = renderHook(() => useSaveClimb(activeBoard), { wrapper });
      const { layout_id: _layout, size_id: _size, ...fields } = climbOptions();

      await act(async () => {
        await result.current.mutateAsync({
          ...fields,
          editorBoard: { boardName: 'quantum', layoutId: 9104, sizeId: 9204 },
        });
      });

      const scope = { boardType: 'quantum', layoutId: 9104, sizeId: 9204 };
      expect(executeWs.mock.calls[0][0].variables.input).toMatchObject(scope);
      expect(afterClimbWrite).toHaveBeenCalledWith(expect.objectContaining({ ...scope, climbUuid: 'quantum-climb' }));
    },
  );

  it('fires showError("saveClimbFailed") on a non-duplicate failure', async () => {
    const executeWs = vi.fn().mockRejectedValue(new Error('boom'));
    const showError = vi.fn();
    const { wrapper } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs, showError });

    const { result } = renderHook(() => useSaveClimb('kilter'), { wrapper });

    await act(async () => {
      result.current.mutate(climbOptions());
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(showError).toHaveBeenCalledWith('saveClimbFailed');
  });

  it('saves the current form after recovering a create whose response was lost', async () => {
    const executeWs = vi
      .fn()
      .mockResolvedValueOnce({ saveClimb: { uuid: 'stable-uuid', replayed: true } })
      .mockResolvedValueOnce({ updateClimb: { uuid: 'stable-uuid', isDraft: true } });
    const afterClimbWrite = vi.fn();
    const { wrapper, queryClient } = createWrapper({ executeWs, afterClimbWrite, captureAuthEpoch: () => 7 });
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ ...climbOptions(), uuid: 'stable-uuid', name: 'Edited after timeout' });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(queryClient.getMutationCache().getAll()[0].options.mutationKey).toEqual(['saveClimb']);
    expect.soft(executeWs.mock.calls[0][1]).toEqual({ resolveOnNext: true, authEpoch: 7 });
    expect.soft(executeWs.mock.calls[1][1]).toEqual({ resolveOnNext: true, authEpoch: 7 });
    expect(executeWs.mock.calls[1][0].variables.input).toMatchObject({
      uuid: 'stable-uuid',
      boardType: 'spray',
      name: 'Edited after timeout',
    });
    expect(executeWs.mock.calls[1][0].variables.input).not.toHaveProperty('layoutId');
    expect(afterClimbWrite).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual({ uuid: 'stable-uuid', isDraft: true });
  });

  it('keeps recovery failed when the current form cannot be saved', async () => {
    const executeWs = vi
      .fn()
      .mockResolvedValueOnce({ saveClimb: { uuid: 'stable-uuid', replayed: true } })
      .mockRejectedValueOnce(new Error('The 24 hour edit window has expired'));
    const afterClimbWrite = vi.fn();
    const { wrapper } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs, afterClimbWrite });
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });

    await act(async () => {
      result.current.mutate({ ...climbOptions(), uuid: 'stable-uuid', name: 'Unsaved edit' });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(afterClimbWrite).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });

  it('suppresses showError when the failure is a duplicate-climb rejection', async () => {
    const duplicate = new GraphQLOperationError([
      { message: 'dup', extensions: { code: 'CLIMB_IS_DUPLICATE', existingClimbUuid: 'x' } },
    ]);
    const executeWs = vi.fn().mockRejectedValue(duplicate);
    const showError = vi.fn();
    const { wrapper } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs, showError });

    const { result } = renderHook(() => useSaveClimb('kilter'), { wrapper });

    await act(async () => {
      result.current.mutate(climbOptions());
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    // The form-level UI renders inline guidance for duplicates, so the
    // generic toast must be skipped.
    expect(showError).not.toHaveBeenCalled();
  });

  it('busts every climb-list cache on success, including the mobile infinite list', async () => {
    const executeWs = vi.fn().mockResolvedValue({ saveClimb: { uuid: 'new-uuid' } });
    const { wrapper, queryClient } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useSaveClimb('kilter'), { wrapper });

    await act(async () => {
      result.current.mutate(climbOptions());
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // Mobile's list reads ['infiniteSearchClimbs'] and its ['searchClimbsCount'];
    // ['searchClimbs'] alone left a new climb invisible there until a refetch.
    expect(invalidatedRoots(invalidateSpy.mock.calls)).toEqual(
      expect.arrayContaining(['searchClimbs', 'infiniteSearchClimbs', 'searchClimbsCount', 'climb', 'myClimbs']),
    );
  });
});

describe('useUpdateClimb (shared)', () => {
  const updateInput = { uuid: 'climb-1', boardType: 'kilter', name: 'New name' };

  it('rejects with "Authentication required to update climbs" when unauthenticated', async () => {
    const updateClimbOffline = vi.fn();
    const { wrapper } = createWrapper({ isAuthenticated: false, updateClimbOffline });
    const { result } = renderHook(() => useUpdateClimb(), { wrapper });

    await act(async () => {
      result.current.mutate(updateInput);
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Authentication required to update climbs');
    expect(updateClimbOffline).not.toHaveBeenCalled();
  });

  it('returns the UpdateClimbResponse on success', async () => {
    const executeWs = vi.fn().mockResolvedValue({ updateClimb: { uuid: 'climb-1', isDraft: false } });
    const { wrapper } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs });

    const { result } = renderHook(() => useUpdateClimb(), { wrapper });

    await act(async () => {
      result.current.mutate(updateInput);
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ uuid: 'climb-1', isDraft: false });
  });

  it('updates and refreshes the explicit Quantum editor scope', async () => {
    const executeWs = vi.fn().mockResolvedValue({ updateClimb: { uuid: 'quantum-climb', isDraft: false } });
    const afterClimbWrite = vi.fn();
    const { wrapper, queryClient } = createWrapper({ executeWs, afterClimbWrite });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useUpdateClimb(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        ...updateInput,
        uuid: 'quantum-climb',
        editorBoard: { boardName: 'quantum', layoutId: 9104, sizeId: 9204 },
      });
    });

    expect(executeWs.mock.calls[0][0].variables.input).toMatchObject({ boardType: 'quantum', sizeId: 9204 });
    expect(executeWs.mock.calls[0][0].variables.input).not.toHaveProperty('editorBoard');
    expect(afterClimbWrite).toHaveBeenCalledWith(
      expect.objectContaining({ boardType: 'quantum', layoutId: 9104, sizeId: 9204 }),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['climb'] });
  });

  it('fires showError("updateClimbFailed") on failure', async () => {
    const executeWs = vi.fn().mockRejectedValue(new Error('boom'));
    const showError = vi.fn();
    const { wrapper } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs, showError });

    const { result } = renderHook(() => useUpdateClimb(), { wrapper });

    await act(async () => {
      result.current.mutate(updateInput);
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(showError).toHaveBeenCalledWith('updateClimbFailed');
  });

  it('busts every climb-list cache on success, including the mobile infinite list', async () => {
    const executeWs = vi.fn().mockResolvedValue({ updateClimb: { uuid: 'climb-1', isDraft: false } });
    const { wrapper, queryClient } = createWrapper({ executeWs: executeWs as unknown as ExecuteWs });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useUpdateClimb(), { wrapper });

    await act(async () => {
      result.current.mutate(updateInput);
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(invalidatedRoots(invalidateSpy.mock.calls)).toEqual(
      expect.arrayContaining(['climb', 'searchClimbs', 'infiniteSearchClimbs', 'searchClimbsCount', 'myClimbs']),
    );
  });
});

describe('saved climb post-write mirror ordering', () => {
  it('awaits mirror completion before invalidating downloaded queries', async () => {
    let finishMirror!: () => void;
    const mirror = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishMirror = resolve;
        }),
    );
    const executeWs = vi.fn().mockResolvedValue({ saveClimb: { uuid: 'saved-uuid' } }) as unknown as ExecuteWs;
    const { wrapper, queryClient } = createWrapper({ executeWs, afterClimbWrite: mirror });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = result.current.mutateAsync(climbOptions());
    });
    await waitFor(() => expect(mirror).toHaveBeenCalledOnce());
    expect(invalidate).not.toHaveBeenCalled();
    await act(async () => {
      finishMirror();
      await pending;
    });
    expect(invalidatedRoots(invalidate.mock.calls)).toContain('infiniteSearchClimbs');
  });

  it('keeps successful save and update results when their local mirror fails', async () => {
    const mirror = vi.fn().mockRejectedValue(new Error('SQLite unavailable'));
    const showError = vi.fn();
    const executeWs = vi.fn().mockResolvedValue({
      saveClimb: { uuid: 'saved-uuid' },
      updateClimb: { uuid: 'updated-uuid' },
    }) as unknown as ExecuteWs;
    const { wrapper } = createWrapper({ executeWs, afterClimbWrite: mirror, showError });
    const save = renderHook(() => useSaveClimb('spray'), { wrapper });
    const update = renderHook(() => useUpdateClimb(), { wrapper });
    await act(async () => {
      expect(await save.result.current.mutateAsync(climbOptions())).toEqual({ uuid: 'saved-uuid' });
      expect(await update.result.current.mutateAsync({ uuid: 'updated-uuid', boardType: 'spray' })).toEqual({
        uuid: 'updated-uuid',
      });
    });
    expect(executeWs).toHaveBeenCalledTimes(2);
    expect(showError.mock.calls).toEqual([['localClimbRefreshFailed'], ['localClimbRefreshFailed']]);
    await waitFor(() => {
      expect(save.result.current.isSuccess).toBe(true);
      expect(update.result.current.isSuccess).toBe(true);
    });
  });

  it('does not mirror a remote save after an account generation transition', async () => {
    const mirror = vi.fn();
    const executeWs = vi.fn().mockResolvedValue({ saveClimb: { uuid: 'saved-uuid' } }) as unknown as ExecuteWs;
    const { wrapper } = createWrapper({
      executeWs,
      afterClimbWrite: mirror,
      captureAuthEpoch: () => 5,
      isAuthEpochCurrent: () => false,
    });
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(climbOptions());
    });
    expect(mirror).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});

describe('durable platform climb writes', () => {
  const uuid = '0123456789ABCDEF0123456789ABCDEF';

  it('returns an offline save and refreshes its list without requiring a network mirror', async () => {
    const queued = { uuid, delivery: 'queued' as const };
    const saveClimbOffline = vi.fn().mockResolvedValue(queued);
    const executeWs = vi.fn();
    const afterClimbWrite = vi.fn();
    const { wrapper, queryClient } = createWrapper({ saveClimbOffline, executeWs, afterClimbWrite });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ ...climbOptions(), uuid, spray_wall_uuid: 'wall-link' });
    });

    await waitFor(() => expect(result.current.data).toEqual(queued));
    expect(saveClimbOffline).toHaveBeenCalledWith(
      expect.objectContaining({ uuid, boardType: 'spray', sprayWallUuid: 'wall-link' }),
      { queryClient },
    );
    expect(executeWs).not.toHaveBeenCalled();
    expect(afterClimbWrite).not.toHaveBeenCalled();
    expect(invalidatedRoots(invalidate.mock.calls)).toContain('infiniteSearchClimbs');
  });

  it('preserves the client identity when a platform declines the local save', async () => {
    const saveClimbOffline = vi.fn().mockResolvedValue(null);
    const executeWs = vi.fn().mockResolvedValue({ saveClimb: { uuid } });
    const { wrapper } = createWrapper({ saveClimbOffline, executeWs });
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ ...climbOptions(), uuid });
    });

    expect(executeWs).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { input: expect.objectContaining({ uuid, boardType: 'spray' }) } }),
      { resolveOnNext: true },
    );
  });

  it('does not bypass a failed local transaction with another remote create', async () => {
    const saveClimbOffline = vi.fn().mockRejectedValue(new Error('Local write could not commit'));
    const executeWs = vi.fn();
    const { wrapper } = createWrapper({ saveClimbOffline, executeWs });
    const { result } = renderHook(() => useSaveClimb('spray'), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ ...climbOptions(), uuid })).rejects.toThrow('could not commit');
    });

    expect(executeWs).not.toHaveBeenCalled();
  });

  it('returns an offline edit without trying to send or fetch canonical data', async () => {
    const queued = { uuid, isDraft: true, delivery: 'queued' as const };
    const updateClimbOffline = vi.fn().mockResolvedValue(queued);
    const executeWs = vi.fn();
    const afterClimbWrite = vi.fn();
    const { wrapper } = createWrapper({ updateClimbOffline, executeWs, afterClimbWrite });
    const { result } = renderHook(() => useUpdateClimb(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ uuid, boardType: 'spray', name: 'Offline edit' });
    });

    await waitFor(() => expect(result.current.data).toEqual(queued));
    expect(executeWs).not.toHaveBeenCalled();
    expect(afterClimbWrite).not.toHaveBeenCalled();
  });

  it('keeps the online receipt ID out of the initial offline write', async () => {
    const queued = { uuid, delivery: 'queued' as const };
    const updateClimbOffline = vi.fn().mockResolvedValue(queued);
    const executeWs = vi.fn();
    const onStart = vi.fn();
    const { wrapper } = createWrapper({ updateClimbOffline, executeWs });
    const { result } = renderHook(() => useUpdateClimb(), { wrapper });
    const input = { uuid, boardType: 'spray', name: 'Repair a failed local create' };

    await act(async () => {
      await result.current.mutateAsync({
        ...input,
        clientMutationId: 'network-receipt',
        onlineAttempt: { retry: false, onStart },
      });
    });

    expect(updateClimbOffline).toHaveBeenCalledWith(input, expect.anything());
    expect(executeWs).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('retries a started online edit with the original receipt after offline saving becomes available', async () => {
    const queued = { uuid, delivery: 'queued' as const };
    const updateClimbOffline = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(queued);
    const response = { uuid, isDraft: true };
    const executeWs = vi
      .fn()
      .mockRejectedValueOnce(new Error('Lost reply'))
      .mockResolvedValueOnce({ updateClimb: response });
    const onStart = vi.fn();
    const { wrapper, queryClient } = createWrapper({ updateClimbOffline, executeWs, captureAuthEpoch: () => 7 });
    const { result } = renderHook(() => useUpdateClimb(), { wrapper });
    const input = { uuid, boardType: 'spray', name: 'Remote edit', clientMutationId: 'network-receipt' };

    await act(async () => {
      await expect(result.current.mutateAsync({ ...input, onlineAttempt: { retry: false, onStart } })).rejects.toThrow(
        'Lost reply',
      );
      await expect(result.current.mutateAsync({ ...input, onlineAttempt: { retry: true, onStart } })).resolves.toEqual(
        response,
      );
    });

    expect(queryClient.getMutationCache().getAll()[0].options.mutationKey).toEqual(['updateClimb']);
    expect(updateClimbOffline).toHaveBeenCalledOnce();
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(executeWs.mock.calls).toEqual([
      [expect.objectContaining({ variables: { input } }), { resolveOnNext: true, authEpoch: 7 }],
      [expect.objectContaining({ variables: { input } }), { resolveOnNext: true, authEpoch: 7 }],
    ]);
  });

  it('retains remote editing on platforms without an applicable local path', async () => {
    const updateClimbOffline = vi.fn().mockResolvedValue(null);
    const executeWs = vi.fn().mockResolvedValue({ updateClimb: { uuid, isDraft: true } });
    const { wrapper } = createWrapper({ updateClimbOffline, executeWs });
    const { result } = renderHook(() => useUpdateClimb(), { wrapper });
    const input = { uuid, boardType: 'kilter', name: 'Remote edit' };

    await act(async () => {
      await result.current.mutateAsync(input);
    });

    expect(executeWs).toHaveBeenCalledWith(expect.objectContaining({ variables: { input } }), { resolveOnNext: true });
  });
});
