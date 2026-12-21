// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  GET_COMP_SETUP,
  GET_GYM_COMPS,
  IMPORT_COMP_LADDER,
  SCHEDULE_COMP,
  SET_COMP_ENTRANT_STATUS,
} from '@boardsesh/graphql/operations';
import { STORY_COMP_SETUP, STORY_GYM_COMPS } from '../../../dev/fixtures/comps';
import { compSetupQueryKey, gymCompsQueryKey } from '../comp-query-keys';

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));

import { useCompSetup, useCompSetupActions, useImportCompLadder } from '../use-comp-setup';
import { useGymComps } from '../use-gym-comps';

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

beforeEach(() => {
  requestMock.mockReset();
});

describe('useGymComps', () => {
  it('asks for the gym and answers in the gym page order', async () => {
    requestMock.mockResolvedValue({ gymComps: [...STORY_GYM_COMPS].reverse() });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useGymComps('gym-1', { enabled: true }), { wrapper });
    await waitFor(() => expect(result.current.comps).toHaveLength(3));
    expect(requestMock).toHaveBeenCalledWith(GET_GYM_COMPS, { gymUuid: 'gym-1' });
    expect(result.current.comps.map((comp) => comp.status)).toEqual(['live', 'scheduled', 'draft']);
  });

  it('sends nothing while the flag is off', () => {
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useGymComps('gym-1', { enabled: false }), { wrapper });
    expect(result.current.comps).toEqual([]);
    expect(requestMock).not.toHaveBeenCalled();
  });
});

describe('useCompSetup', () => {
  it('reads the staff view and passes null through', async () => {
    requestMock.mockResolvedValue({ compSetup: null });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useCompSetup('comp-1', { enabled: true }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(requestMock).toHaveBeenCalledWith(GET_COMP_SETUP, { compUuid: 'comp-1' });
  });
});

describe('useCompSetupActions', () => {
  it('sends the write, stores the answered comp and refreshes the gym list', async () => {
    const scheduled = { ...STORY_COMP_SETUP, status: 'scheduled' as const };
    requestMock.mockResolvedValue({ scheduleComp: scheduled });
    const { queryClient, wrapper } = createWrapper();
    queryClient.setQueryData(gymCompsQueryKey(STORY_COMP_SETUP.gymUuid), STORY_GYM_COMPS);
    const { result } = renderHook(() => useCompSetupActions(), { wrapper });

    let answer: unknown;
    await act(async () => {
      answer = await result.current.run('scheduleComp', { compUuid: STORY_COMP_SETUP.uuid });
    });

    expect(requestMock).toHaveBeenCalledWith(SCHEDULE_COMP, { compUuid: STORY_COMP_SETUP.uuid });
    expect(answer).toBe(scheduled);
    expect(queryClient.getQueryData(compSetupQueryKey(STORY_COMP_SETUP.uuid))).toBe(scheduled);
    expect(queryClient.getQueryState(gymCompsQueryKey(STORY_COMP_SETUP.gymUuid))?.isInvalidated).toBe(true);
  });

  it('rejects with the server error and leaves the cache alone', async () => {
    const serverError = Object.assign(new Error('refused'), {
      response: { errors: [{ message: 'A comp needs a start time and at least one category to be scheduled.' }] },
    });
    requestMock.mockRejectedValue(serverError);
    const { queryClient, wrapper } = createWrapper();
    queryClient.setQueryData(compSetupQueryKey(STORY_COMP_SETUP.uuid), STORY_COMP_SETUP);
    const { result } = renderHook(() => useCompSetupActions(), { wrapper });

    await act(async () => {
      await expect(result.current.run('scheduleComp', { compUuid: STORY_COMP_SETUP.uuid })).rejects.toBe(serverError);
    });
    expect(queryClient.getQueryData(compSetupQueryKey(STORY_COMP_SETUP.uuid))).toBe(STORY_COMP_SETUP);
    // The refusal usually means another phone changed the comp: read it again.
    expect(queryClient.getQueryState(compSetupQueryKey(STORY_COMP_SETUP.uuid))?.isInvalidated).toBe(true);
  });

  it('leaves the gym list alone after a check-in', async () => {
    requestMock.mockResolvedValue({ setCompEntrantStatus: STORY_COMP_SETUP });
    const { queryClient, wrapper } = createWrapper();
    queryClient.setQueryData(gymCompsQueryKey(STORY_COMP_SETUP.gymUuid), STORY_GYM_COMPS);
    const { result } = renderHook(() => useCompSetupActions(), { wrapper });

    await act(async () => {
      await result.current.run('setCompEntrantStatus', { entrantUuid: 'entrant-1', status: 'checked_in' });
    });
    expect(requestMock).toHaveBeenCalledWith(SET_COMP_ENTRANT_STATUS, {
      entrantUuid: 'entrant-1',
      status: 'checked_in',
    });
    expect(queryClient.getQueryState(gymCompsQueryKey(STORY_COMP_SETUP.gymUuid))?.isInvalidated).toBe(false);
  });

  it('sends one write at a time, so answers land in the order they were sent', async () => {
    const first = { ...STORY_COMP_SETUP, name: 'First' };
    const second = { ...STORY_COMP_SETUP, name: 'Second' };
    let answerFirst: (value: unknown) => void = () => {};
    requestMock
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ setCompEntrantStatus: second });
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(() => useCompSetupActions(), { wrapper });

    let writes: Promise<unknown>[] = [];
    act(() => {
      writes = [
        result.current.run('setCompEntrantStatus', { entrantUuid: 'a', status: 'checked_in' }),
        result.current.run('setCompEntrantStatus', { entrantUuid: 'b', status: 'checked_in' }),
      ];
    });
    await waitFor(() => expect(requestMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      answerFirst({ setCompEntrantStatus: first });
      await Promise.all(writes);
    });
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData(compSetupQueryKey(STORY_COMP_SETUP.uuid))).toMatchObject({ name: 'Second' });
  });
});

describe('useImportCompLadder', () => {
  it('answers the counts and stores the comp', async () => {
    requestMock.mockResolvedValue({ importCompLadder: { imported: 12, skipped: 2, comp: STORY_COMP_SETUP } });
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(() => useImportCompLadder(), { wrapper });
    const variables = { input: { categoryUuid: 'category-1', playlistUuid: 'playlist-1' } };

    let counts: { imported: number; skipped: number } | undefined;
    await act(async () => {
      counts = await result.current.mutateAsync(variables);
    });

    expect(requestMock).toHaveBeenCalledWith(IMPORT_COMP_LADDER, variables);
    expect(counts).toMatchObject({ imported: 12, skipped: 2 });
    expect(queryClient.getQueryData(compSetupQueryKey(STORY_COMP_SETUP.uuid))).toBe(STORY_COMP_SETUP);
  });
});
