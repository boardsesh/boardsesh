// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateGymInput } from '@boardsesh/shared-schema';
import { useCreateGym } from '../use-create-gym';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => randomUUID() }));

const details = { name: 'Boulder Space', latitude: 52.37, longitude: 4.89 };
const gym = { uuid: randomUUID() };
const unknownField = 'Field "clientMutationId" is not defined by type "CreateGymInput".';
const oldSchema = { response: { status: 400, errors: [{ message: unknownField }] } };

function renderSave() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const { result } = renderHook(() => useCreateGym(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return (input: CreateGymInput) => result.current.mutateAsync(input);
}

function sentKey(index: number): string {
  return request.mock.calls[index][1].input.clientMutationId;
}

beforeEach(() => {
  request.mockReset().mockResolvedValue({ createGym: gym });
});
afterEach(cleanup);

describe('useCreateGym', () => {
  it('reuses a save after a timeout across duplicate confirmations and retires the key on success', async () => {
    const save = renderSave();
    request.mockRejectedValueOnce(new Error('timeout'));
    await act(async () => {
      await expect(save(details)).rejects.toThrow('timeout');
      await expect(
        save({
          ...details,
          duplicateCheck: { mode: 'CONFIRMED_SEPARATE', acknowledgedGymUuids: [gym.uuid] },
        }),
      ).resolves.toEqual(gym);
      await save(details);
    });
    expect(sentKey(0)).toEqual(expect.any(String));
    expect(sentKey(1)).toBe(sentKey(0));
    expect(sentKey(2)).not.toBe(sentKey(0));
  });

  it('never sends an unkeyed retry when an older server rejects the field', async () => {
    const save = renderSave();
    request.mockRejectedValueOnce(oldSchema);
    await act(async () => {
      await expect(save(details)).rejects.toBe(oldSchema);
    });
    expect(request).toHaveBeenCalledOnce();
    expect(sentKey(0)).toEqual(expect.any(String));
  });

  it.each([{ name: 'Annex' }, { address: 'Second Street' }, { longitude: 4.8901 }])(
    'starts a different save after the climber changes %o',
    async (change) => {
      const save = renderSave();
      request.mockRejectedValueOnce(new Error('timeout'));
      await act(async () => {
        await expect(save(details)).rejects.toThrow('timeout');
        await save({ ...details, ...change });
      });
      expect(sentKey(1)).not.toBe(sentKey(0));
    },
  );
});
