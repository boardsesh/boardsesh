import { expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DELETE_TICK } from '@boardsesh/graphql/operations';
import { DELETE_TICK_WITH_VIDEOS } from '@boardsesh/graphql/operations/climb-videos';
import type { ExecuteHttp } from '../adapter';
import { accumulatedLogbookQueryKey, toLogbookEntry, type LogbookEntry } from '../logbook-keys';
import { useDeleteTick } from '../use-mutate-tick';
import { useSaveTick } from '../use-save-tick';
import { createWrapper } from './test-helpers';

const tick = (uuid: string) => ({
  uuid,
  climbUuid: 'climb-1',
  angle: 40,
  isMirror: false,
  status: 'send' as const,
  attemptCount: 1,
  quality: null,
  difficulty: null,
  comment: '',
  climbedAt: '2026-12-24T10:00:00.000Z',
});
const SAVE = {
  climbUuid: 'climb-1',
  angle: 40,
  isMirror: false,
  status: 'send' as const,
  attemptCount: 1,
  isBenchmark: false,
  comment: '',
  climbedAt: '2026-12-24T10:00:00.000Z',
};

it.each([
  ['a uuid', 'log-1', DELETE_TICK],
  ['one without its videos', { uuid: 'log-1', withVideos: false }, DELETE_TICK],
  ['one with its videos', { uuid: 'log-1', withVideos: true }, DELETE_TICK_WITH_VIDEOS],
] as const)(
  'deletes %s with the request that says so, and takes it out of the logbook',
  async (_what, log, document) => {
    const executeHttp = vi.fn(async () => ({ deleteTick: true }));
    const { wrapper, queryClient } = createWrapper({ executeHttp: executeHttp as unknown as ExecuteHttp });
    const key = accumulatedLogbookQueryKey('kilter');
    queryClient.setQueryData(key, [toLogbookEntry(tick('log-1')), toLogbookEntry(tick('log-2'))]);
    const { result } = renderHook(() => useDeleteTick(), { wrapper });
    await act(() => result.current.mutateAsync(log));
    expect(executeHttp.mock.calls).toEqual([[document, { uuid: 'log-1' }]]);
    expect(queryClient.getQueryData<LogbookEntry[]>(key)?.map(({ uuid }) => uuid)).toEqual(['log-2']);
  },
);

it('says nothing about videos in a delete that did not mention them', () => {
  expect(DELETE_TICK).not.toContain('withVideos');
  expect(DELETE_TICK_WITH_VIDEOS).toContain('withVideos: true');
});

it('saves a log under the name it was given, the same one every time, and names none otherwise', async () => {
  const executeHttp = vi.fn(async (_document: unknown, _variables: { input: { uuid?: string } }) => ({
    saveTick: tick('log-9'),
  }));
  const { wrapper } = createWrapper({ executeHttp: executeHttp as unknown as ExecuteHttp });
  const { result } = renderHook(() => useSaveTick('kilter'), { wrapper });
  await act(() => result.current.mutateAsync({ ...SAVE, uuid: 'log-9' }));
  await act(() => result.current.mutateAsync({ ...SAVE, uuid: 'log-9' }));
  await act(() => result.current.mutateAsync(SAVE));
  expect(executeHttp.mock.calls.map(([, { input }]) => input.uuid)).toEqual(['log-9', 'log-9', undefined]);
  expect(executeHttp.mock.calls[2][1].input).not.toHaveProperty('uuid');
});
