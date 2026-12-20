import { act, renderHook } from '@testing-library/react';
import { GraphQLMutationTimeoutError } from '@boardsesh/graphql-client';
import { afterEach, expect, it, vi } from 'vitest';
import type { BoardAdapter } from '../adapter';
import { useUpdateClimb } from '../use-save-climb';
import { createWrapper } from './test-helpers';

const edit = {
  uuid: 'stable-climb',
  boardType: 'spray',
  clientMutationId: 'edit-receipt',
  sprayWallUuid: 'wall-capability',
  name: 'Never sent in a receipt lookup',
  frames: 'p1234r12',
};
const committed = { uuid: edit.uuid, isDraft: false };

function arrange(
  overrides: Partial<BoardAdapter> = {},
  error: Error = new GraphQLMutationTimeoutError('UpdateClimb', 30_000),
) {
  const executeWs = vi.fn().mockRejectedValue(error);
  const readClimbUpdateReceipt = vi.fn().mockResolvedValue(committed);
  const afterClimbWrite = vi.fn();
  const showError = vi.fn();
  const { wrapper } = createWrapper({
    executeWs,
    readClimbUpdateReceipt,
    captureAuthEpoch: () => 7,
    isAuthEpochCurrent: (epoch) => epoch === 7,
    afterClimbWrite,
    showError,
    ...overrides,
  });
  const { result } = renderHook(() => useUpdateClimb(), { wrapper });
  return { result, error, readClimbUpdateReceipt, executeWs, afterClimbWrite, showError };
}

afterEach(() => {
  vi.useRealTimers();
});

it('confirms a timed-out edit once and mirrors it without replaying the mutation', async () => {
  const { result, readClimbUpdateReceipt, executeWs, afterClimbWrite, showError } = arrange();
  await act(async () => {
    await expect(result.current.mutateAsync(edit)).resolves.toEqual(committed);
  });
  expect(readClimbUpdateReceipt).toHaveBeenCalledExactlyOnceWith(
    {
      clientMutationId: edit.clientMutationId,
      climbUuid: edit.uuid,
      boardType: edit.boardType,
      sprayWallUuid: edit.sprayWallUuid,
    },
    expect.any(AbortSignal),
  );
  expect(executeWs).toHaveBeenCalledOnce();
  expect(afterClimbWrite).toHaveBeenCalledOnce();
  expect(showError).not.toHaveBeenCalled();
});

it.each([
  ['absent', () => Promise.resolve(null)],
  ['unavailable', () => Promise.reject(new Error('Schema missing'))],
  ['wrong climb', () => Promise.resolve({ ...committed, uuid: 'another' })],
] as const)('preserves the original failure when the receipt is %s', async (_reason, lookup) => {
  const readClimbUpdateReceipt = vi.fn(() => lookup());
  const { result, error, afterClimbWrite, executeWs } = arrange({ readClimbUpdateReceipt });
  await act(async () => {
    await expect(result.current.mutateAsync(edit)).rejects.toBe(error);
  });
  expect(readClimbUpdateReceipt).toHaveBeenCalledOnce();
  expect(executeWs).toHaveBeenCalledOnce();
  expect(afterClimbWrite).not.toHaveBeenCalled();
});

it('ignores a result after the account changes during confirmation', async () => {
  let current = true;
  const readClimbUpdateReceipt = vi.fn(async () => {
    current = false;
    return committed;
  });
  const { result, error, afterClimbWrite } = arrange({ isAuthEpochCurrent: () => current, readClimbUpdateReceipt });
  await act(async () => {
    await expect(result.current.mutateAsync(edit)).rejects.toBe(error);
  });
  expect(readClimbUpdateReceipt).toHaveBeenCalledOnce();
  expect(afterClimbWrite).not.toHaveBeenCalled();
});

it('skips a lookup after an account change on the socket', async () => {
  let current = true;
  const { result, error, readClimbUpdateReceipt } = arrange({ isAuthEpochCurrent: () => current });
  await act(async () => {
    await expect(
      result.current.mutateAsync({
        ...edit,
        onlineAttempt: {
          retry: false,
          onStart: () => {
            current = false;
          },
        },
      }),
    ).rejects.toBe(error);
  });
  expect(readClimbUpdateReceipt).not.toHaveBeenCalled();
});

it.each([
  [new Error("GraphQL mutation 'UpdateClimb' timed out after 30000ms"), edit],
  [new GraphQLMutationTimeoutError('SaveClimb', 30_000), edit],
  [new GraphQLMutationTimeoutError('UpdateClimb', 30_000), { ...edit, clientMutationId: undefined }],
] as const)('skips unconfirmed deadlines or edits without IDs, case %#', async (failure, input) => {
  const { result, readClimbUpdateReceipt } = arrange({}, failure);
  await act(async () => {
    await expect(result.current.mutateAsync(input)).rejects.toBe(failure);
  });
  expect(readClimbUpdateReceipt).not.toHaveBeenCalled();
});

it('bounds confirmation to two seconds even when the transport ignores abort', async () => {
  vi.useFakeTimers();
  const readClimbUpdateReceipt = vi.fn((_identity: unknown, _signal: AbortSignal) => new Promise<never>(() => {}));
  const { result, error } = arrange({ readClimbUpdateReceipt });
  await act(async () => {
    const failed = result.current.mutateAsync(edit).catch((failure: unknown) => failure);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(readClimbUpdateReceipt).toHaveBeenCalledOnce();
    expect(readClimbUpdateReceipt.mock.calls[0][1].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(failed).resolves.toBe(error);
    expect(readClimbUpdateReceipt.mock.calls[0][1].aborted).toBe(true);
  });
});
