import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { accumulatedLogbookQueryKey, type LogbookEntry } from '../logbook-keys';
import type { SaveTickOptions } from '../tick-helpers';
import { useSaveTick } from '../use-save-tick';
import { createWrapper } from './test-helpers';

const standalone = {
  boardType: 'kilter',
  climbUuid: 'problem',
  angle: 40,
  quality: null,
  ratingUpdatedAt: null,
  difficulty: 22,
  difficultyUpdatedAt: '2026-08-01T00:00:00Z',
};
const starEdit: SaveTickOptions = {
  climbUuid: 'problem',
  angle: 40,
  isMirror: false,
  status: 'attempt',
  attemptCount: 1,
  isBenchmark: false,
  quality: 4,
  qualityEdited: true,
  difficulty: 22,
  difficultyEdited: false,
  comment: '',
  climbedAt: '2026-07-01T00:00:00Z',
  opinionAt: '2026-09-01T00:00:00Z',
};

async function queueFirstTick(options: SaveTickOptions) {
  const key = accumulatedLogbookQueryKey('kilter');
  const entries: LogbookEntry[] = [];
  const { wrapper, queryClient } = createWrapper({
    saveTickOffline: async ({ input }, helpers) => {
      expect(input).not.toHaveProperty('priorOpinion');
      entries.push(...(helpers.queryClient.getQueryData<LogbookEntry[]>(key) ?? []));
      return { ...input, uuid: 'queued', quality: input.quality ?? null, difficulty: input.difficulty ?? null };
    },
  });
  queryClient.setQueryData(key, []);
  const { result } = renderHook(() => useSaveTick('kilter'), { wrapper });
  await act(async () => {
    await result.current.mutateAsync(options);
  });
  entries.push(...(queryClient.getQueryData<LogbookEntry[]>(key) ?? []));
  expect(entries.map((entry) => entry.uuid)).toEqual([expect.stringMatching(/^temp-/), 'queued']);
  return entries.map((entry) => entry.currentOpinion);
}

it('retains the standalone grade and its original clock throughout a stars-only first save', async () => {
  const opinions = await queueFirstTick({ ...starEdit, priorOpinion: standalone });
  for (const opinion of opinions) {
    expect(opinion).toMatchObject({ ...standalone, quality: 4, ratingUpdatedAt: starEdit.opinionAt });
  }
});

it('leaves an unknown grade unresolved instead of inventing a withdrawal from a tick snapshot', async () => {
  const opinions = await queueFirstTick(starEdit);
  for (const opinion of opinions) {
    expect(opinion).toMatchObject({ partial: true, quality: 4, difficulty: null, difficultyUpdatedAt: null });
  }
});

it('timestamps an explicit grade withdrawal even with a prefilled grade', async () => {
  const opinions = await queueFirstTick({
    ...starEdit,
    priorOpinion: standalone,
    difficulty: null,
    difficultyEdited: true,
  });
  for (const opinion of opinions) {
    expect(opinion).toMatchObject({ difficulty: null, difficultyUpdatedAt: starEdit.opinionAt });
  }
});

it('keeps the unresolved grade on the next queued stars edit before the first pull', async () => {
  const opinions = await queueFirstTick({
    ...starEdit,
    priorOpinion: {
      ...standalone,
      partial: true,
      quality: 3,
      ratingUpdatedAt: standalone.difficultyUpdatedAt,
      difficulty: null,
      difficultyUpdatedAt: null,
    },
  });
  for (const opinion of opinions) {
    expect(opinion).toMatchObject({ partial: true, quality: 4, difficulty: null, difficultyUpdatedAt: null });
  }
});
