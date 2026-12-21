import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { GET_MY_CLIMB_OPINION, UPDATE_TICK, type UpdateTickResponse } from '@boardsesh/graphql/operations';
import type { ExecuteHttp } from '../adapter';
import { accumulatedLogbookQueryKey, toLogbookEntry } from '../logbook-keys';
import { useUpdateTick } from '../use-mutate-tick';
import { createWrapper } from './test-helpers';

function updatedTick(quality: number | null = 4): UpdateTickResponse['updateTick'] {
  return {
    uuid: 'tick-1',
    boardId: null,
    boardDisplayName: null,
    status: 'attempt',
    attemptCount: 5,
    quality,
    difficulty: 18,
    isBenchmark: false,
    comment: 'Updated',
    climbedAt: '2026-06-01T00:00:00.000Z',
    angle: 25,
    updatedAt: '2026-06-02T00:00:00.000Z',
  };
}

describe('direct tick edits without SQLite', () => {
  it.each(['success', 'failure'])('reconciles a direct clear without a device mirror after read %s', async (read) => {
    const source = { boardType: 'kilter', climbUuid: 'climb-1', angle: 40 };
    const prior = {
      ...source,
      difficulty: 22,
      quality: 4,
      ratingUpdatedAt: '2026-05-01T00:00:00.000Z',
      difficultyUpdatedAt: '2026-05-01T00:00:00.000Z',
    };
    const opinionAt = '2026-06-01T00:00:00.000Z';
    const executeHttp = vi.fn(async (document: string) => {
      if (document === UPDATE_TICK) {
        return { updateTick: { ...updatedTick(1), angle: 40, difficulty: null } };
      }
      if (read === 'failure') {
        throw new Error('disconnected');
      }
      return { getMyClimbOpinion: { ...prior, quality: 5, difficulty: null, difficultyUpdatedAt: opinionAt } };
    });
    const { wrapper, queryClient } = createWrapper({ executeHttp: executeHttp as unknown as ExecuteHttp });
    const key = accumulatedLogbookQueryKey('kilter');
    const original = toLogbookEntry({
      ...updatedTick(1),
      status: 'send',
      angle: 40,
      climbUuid: source.climbUuid,
      isMirror: false,
      currentOpinion: prior,
    });
    queryClient.setQueryData(key, [
      original,
      { ...original, uuid: 'sibling', quality: 2, difficulty: 24 },
      { ...original, uuid: 'other', angle: 30, currentOpinion: undefined },
    ]);
    const view = renderHook(useUpdateTick, { wrapper });
    await act(async () => {
      await view.result.current.mutateAsync({
        uuid: 'tick-1',
        input: { difficultyEdited: true, difficulty: null, opinionAt },
      });
    });
    expect(executeHttp).toHaveBeenCalledWith(GET_MY_CLIMB_OPINION, source);
    const currentOpinion = { difficulty: null, difficultyUpdatedAt: opinionAt, quality: read === 'success' ? 5 : 4 };
    expect(queryClient.getQueryData(key)).toMatchObject([
      { quality: 1, difficulty: null, currentOpinion },
      { quality: 2, difficulty: 24, currentOpinion },
      { angle: 30, currentOpinion: undefined },
    ]);
    view.unmount();
    queryClient.clear();
  });
});

describe('decision ordering when a direct edit completes', () => {
  const first = '2026-06-01T12:00:00.000Z';
  const second = '2026-06-01T12:05:00.000Z';
  const third = '2026-06-01T12:10:00.000Z';
  const key = accumulatedLogbookQueryKey('kilter');
  const cached = {
    boardType: 'kilter',
    climbUuid: 'climb-1',
    angle: 25,
    quality: 4,
    difficulty: 22,
    ratingUpdatedAt: second,
    difficultyUpdatedAt: second,
    updatedAt: '2026-06-01T12:05:00.000100Z',
  };
  const original = toLogbookEntry({
    ...updatedTick(4),
    status: 'attempt',
    climbUuid: cached.climbUuid,
    isMirror: false,
    currentOpinion: cached,
  });
  const input = { qualityEdited: true, quality: 1, difficultyEdited: true, difficulty: 19 };
  const response = { updateTick: { ...updatedTick(1), difficulty: 19 } };

  it.each([
    { opinionAt: first, qualityOpinionAt: first, quality: 4, difficulty: 22 },
    { opinionAt: third, qualityOpinionAt: first, quality: 4, difficulty: 19 },
    { opinionAt: third, qualityOpinionAt: third, quality: 1, difficulty: 19 },
  ])(
    'compares each decision on timeout ($opinionAt, $qualityOpinionAt)',
    async ({ opinionAt, qualityOpinionAt, quality, difficulty }) => {
      const executeHttp = vi.fn(async (document: string) => {
        if (document === UPDATE_TICK) {
          return response;
        }
        return new Promise<never>(() => {});
      });
      const { wrapper, queryClient } = createWrapper({ executeHttp: executeHttp as unknown as ExecuteHttp });
      queryClient.setQueryData(key, [original, { ...original, uuid: 'sibling' }]);
      const view = renderHook(useUpdateTick, { wrapper });
      vi.useFakeTimers();
      try {
        await act(async () => {
          const mutation = view.result.current.mutateAsync({
            uuid: original.uuid,
            input: { ...input, opinionAt, qualityOpinionAt },
          });
          await vi.advanceTimersByTimeAsync(3000);
          await mutation;
        });
        const currentOpinion = { quality, difficulty };
        expect(queryClient.getQueryData(key)).toMatchObject([
          { quality: 1, difficulty: 19, currentOpinion },
          { quality: 4, difficulty: 18, currentOpinion },
        ]);
      } finally {
        vi.useRealTimers();
        view.unmount();
        queryClient.clear();
      }
    },
  );

  it('retains a newer sibling revision that arrived while the opinion read was in flight', async () => {
    const latest = { ...cached, quality: null, difficulty: null, updatedAt: '2026-06-01T12:05:00.000101Z' };
    const executeHttp = vi.fn(async (document: string) => {
      if (document === UPDATE_TICK) {
        return response;
      }
      queryClient.setQueryData(key, [original, { ...original, uuid: 'sibling', currentOpinion: latest }]);
      return { getMyClimbOpinion: cached };
    });
    const { wrapper, queryClient } = createWrapper({ executeHttp: executeHttp as unknown as ExecuteHttp });
    queryClient.setQueryData(key, [original]);
    const view = renderHook(useUpdateTick, { wrapper });
    await act(async () => {
      await view.result.current.mutateAsync({ uuid: original.uuid, input: { ...input, opinionAt: first } });
    });
    expect(queryClient.getQueryData(key)).toMatchObject([
      { quality: 1, difficulty: 19, currentOpinion: latest },
      { quality: 4, difficulty: 18, currentOpinion: latest },
    ]);
    view.unmount();
    queryClient.clear();
  });
});
