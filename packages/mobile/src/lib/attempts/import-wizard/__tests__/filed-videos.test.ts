import { beforeEach, expect, it, vi } from 'vitest';

const pipeline = vi.hoisted(() => ({ filedForYou: vi.fn(), undo: vi.fn(), undoTrim: vi.fn(), undoAll: vi.fn() }));
vi.mock('../../import-pipeline/pipeline', () => ({ importPipeline: pipeline }));

import { climb } from '../../check-questions/__tests__/import';
import { readFiled, undoEverything, undoOne, undoTrimOf } from '../filed-videos';

beforeEach(() => vi.clearAllMocks());

it('reads what was filed, with the doubt about it', async () => {
  const video = { id: 'a', filedAt: 1, project: climb('one'), outcome: 'send', by: {}, refusal: null, trimmedMs: 9000 };
  const reason = { key: 'bulk.logged', times: { time: 5 } };
  pipeline.filedForYou.mockResolvedValue([{ ...video, reason, doubt: true, doubtReason: { key: 'bulk.checkFinish' } }]);
  expect(await readFiled()).toEqual([
    {
      id: 'a',
      project: video.project,
      outcome: 'send',
      reason,
      isDoubted: true,
      doubtReason: { key: 'bulk.checkFinish' },
      trimmedMs: 9000,
    },
  ]);
});

it('says how many went back, and why the others stay', async () => {
  pipeline.undo.mockResolvedValueOnce({ isUndone: true }).mockResolvedValueOnce({ isUndone: false, reason: 'posting' });
  expect(await undoOne('a')).toEqual({ count: 1, refused: [] });
  expect(await undoOne('b')).toEqual({ count: 0, refused: ['posting'] });
  pipeline.undoTrim.mockResolvedValueOnce({ isUndone: false, reason: 'edited' });
  expect(await undoTrimOf('a')).toEqual({ count: 0, refused: ['edited'] });
  pipeline.undoAll.mockResolvedValue({
    undone: ['a', 'b'],
    refused: [
      { id: 'c', reason: 'not-filed' },
      { id: 'd', reason: 'something new' },
    ],
  });
  expect(await undoEverything()).toEqual({ count: 2, refused: ['notFiled', 'failed'] });
});
