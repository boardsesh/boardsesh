import { act, renderHook } from '@testing-library/react';
import { execute, type Client } from '@boardsesh/graphql-client';
import { expect, it, vi } from 'vitest';
import { useSaveClimb } from '../use-save-climb';
import { createWrapper } from './test-helpers';

const edit = {
  uuid: 'stable-uuid',
  layout_id: 1,
  name: 'Edited after timeout',
  description: '',
  is_draft: true,
  frames: 'p1234r12',
  frames_count: 1,
  frames_pace: 0,
  angle: 40,
};

it.each(['SaveClimb', 'UpdateClimb'])('keeps a recovered edit when %s loses its completion frame', async (missing) => {
  const saved = { uuid: edit.uuid, isDraft: true };
  const unsubscribe = vi.fn();
  // Exercise the real executor with only the wire itself replaced. Recovery
  // takes two independent requests, either of which can lose its final frame.
  const client = {
    subscribe({ query }: { query: string }, sink: { next: (payload: unknown) => void; complete: () => void }) {
      const operation = query.includes('mutation SaveClimb') ? 'SaveClimb' : 'UpdateClimb';
      const response =
        operation === 'SaveClimb' ? { saveClimb: { uuid: edit.uuid, replayed: true } } : { updateClimb: saved };
      sink.next({ data: response });
      if (operation !== missing) {
        sink.complete();
      }
      return unsubscribe;
    },
  } as unknown as Client;
  const afterClimbWrite = vi.fn();
  const { wrapper } = createWrapper({
    executeWs: (operation, options) => execute(client, operation, { ...options, timeoutMs: 25 }),
    afterClimbWrite,
  });
  const { result } = renderHook(() => useSaveClimb('kilter'), { wrapper });

  await act(async () => {
    await expect(result.current.mutateAsync(edit)).resolves.toEqual(saved);
  });
  expect(afterClimbWrite).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledTimes(2);
});
