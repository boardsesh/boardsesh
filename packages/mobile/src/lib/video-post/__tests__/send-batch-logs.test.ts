import { describe, expect, it } from 'vitest';
import { LogNotSaved } from '../log-not-saved';
import { choice, video } from './approved-send';
import { phone, setup } from './send-batch-harness';
import { queueSends } from '../send-batch';

describe('the log of each video', () => {
  const posted = () => phone.queue.mock.calls.map(([{ logUuid, isBoundToLog }]) => [logUuid, isBoundToLog]);

  it.each(['trim', 'log', 'result', 'queue status', 'audience', 'file'] as const)(
    'holds back just the affected send when its %s changes while saving a new log',
    async (change) => {
      const { batch, rows, update } = setup();
      const first = choice('a', { uuid: null });
      const save = first.log.settle;
      first.log.settle = async (boardUuid) => {
        if (change === 'trim') {
          rows.set('a', { ...video('a'), startMs: 5000 });
        }
        if (change === 'log') {
          rows.set('a', { ...video('a'), tickUuid: 'elsewhere' });
        }
        if (change === 'result') {
          rows.set('a', { ...video('a'), outcome: 'try' });
        }
        if (change === 'queue status') {
          phone.local.mockImplementation((_board, climb) =>
            climb === 'climb-a' ? [{ status: { kind: 'queued' } }] : [],
          );
        }
        if (change === 'audience') {
          batch.isLogGood.mockImplementation(({ attempt }) => attempt.id !== 'a');
        }
        if (change === 'file') {
          batch.archive.uri = (id) => (id === 'a' ? 'replaced-a' : 'source-' + id);
        }
        return save(boardUuid);
      };
      await queueSends({ ...batch, selected: [first, choice('b')] });
      expect(posted()).toEqual([['log-b', false]]);
      expect(batch.onLogSaved.mock.calls).toEqual([['a', expect.objectContaining({ uuid: 'log-a' })]]);
      expect(batch.onSkipped.mock.calls).toEqual([['a', 'other']]);
      expect(update).toHaveBeenCalledExactlyOnceWith('b', expect.objectContaining({ postId: 'first' }));
      expect(phone.release).toHaveBeenCalledTimes(2);
    },
  );

  it('accepts a video filed under the very log just saved', async () => {
    const { batch, rows } = setup();
    const first = choice('a', { uuid: null });
    first.board = { uuid: 'board-a', name: 'First', gymUuid: null, gymName: null, seenBy: 'EVERYONE' };
    const save = first.log.settle;
    first.log.settle = async (boardUuid) => {
      rows.set('a', { ...video('a'), tickUuid: 'log-a' });
      return save(boardUuid);
    };
    await queueSends({ ...batch, selected: [first] });
    expect(posted()).toEqual([['log-a', false]]);
    expect(save).toHaveBeenCalledExactlyOnceWith('board-a');
    expect(phone.queue.mock.calls[0][0].boardUuid).toBe('board-a');
    expect(batch.onSkipped).not.toHaveBeenCalled();
  });

  it('is its own, for its own people, and gives the climb the way it was up for that log', async () => {
    const { batch, update } = setup();
    const { target } = choice('b').log;
    const steep = { ...target, climb: { ...target.climb, angle: 55, isMirror: false } };
    const settle = async () => ({ uuid: 'other', audience: 'only_me' as const, target: steep });
    await queueSends({
      ...batch,
      selected: [choice('a'), choice('b', { uuid: 'other', audience: 'only_me', settle })],
    });
    expect(posted()).toEqual([
      ['log-a', false],
      ['other', true],
    ]);
    expect(phone.queue.mock.calls[1][0].climb).toMatchObject({ uuid: 'climb-b', angle: 55, isMirror: false });
    expect(update).toHaveBeenLastCalledWith('b', expect.objectContaining({ tickUuid: 'other', angle: 55 }));
  });

  it('only goes to a server that knows logs when nobody knows who can see it', async () => {
    const { batch } = setup();
    await queueSends({ ...batch, selected: [choice('a', { audience: 'unknown' })] });
    expect(posted()).toEqual([['log-a', true]]);
  });

  it.each([null, 'temp-1'])('is never left open: %s posts nothing, and the next one goes on', async (uuid) => {
    const { batch } = setup();
    const { target } = choice('a').log;
    const settle = async () => ({ uuid, audience: 'public' as const, target });
    await queueSends({ ...batch, selected: [choice('a', { uuid, settle }), choice('b')] });
    expect([posted(), batch.onSkipped.mock.calls]).toEqual([[['log-b', false]], [['a', 'other']]]);
  });

  it('keeps only its own video back when it is refused, and says why', async () => {
    const { batch } = setup();
    const settle = () => Promise.reject(new LogNotSaved('Your log didn’t save.'));
    await queueSends({ ...batch, selected: [choice('a', { uuid: null, settle }), choice('b')] });
    expect(posted()).toEqual([['log-b', false]]);
    expect(batch.onSkipped.mock.calls).toEqual([['a', { words: 'Your log didn’t save.' }]]);
    expect(batch.onLogSaved).not.toHaveBeenCalled();
  });

  it('stays when they stop while it is being saved, and then no video goes up', async () => {
    const { batch, controller } = setup();
    const { target } = choice('a').log;
    const settle = async () => {
      controller.abort();
      return { uuid: 'log-a', audience: 'public' as const, target };
    };
    await queueSends({ ...batch, selected: [choice('a', { uuid: null, settle }), choice('b')] });
    expect(phone.queue).not.toHaveBeenCalled();
    expect(batch.onLogSaved).toHaveBeenCalledOnce();
  });

  it('is told about when it was saved and the video failed, so a second try makes no other', async () => {
    const { batch } = setup();
    phone.queue.mockReset().mockRejectedValue(new Error('disk'));
    await queueSends({ ...batch, selected: [choice('a', { uuid: null }), choice('b')] });
    expect(batch.onLogSaved.mock.calls).toEqual([['a', expect.objectContaining({ uuid: 'log-a' })]]);
    expect(batch.onSkipped.mock.calls).toEqual([
      ['a', 'other'],
      ['b', 'other'],
    ]);
  });

  it.each(['before', 'while', 'after'])('has to be good still: gone %s its video is made', async (when) => {
    const { batch } = setup();
    const first = choice('a');
    if (when === 'while') {
      batch.isLogStillGood.mockImplementation(async ({ attempt }) => {
        expect(phone.make.mock.lastCall?.[0].uri).toBe('source-' + attempt.id);
        return attempt.id === 'b';
      });
    } else {
      const isGoodUntilAsked = () => when === 'after' && !batch.isLogStillGood.mock.calls.length;
      batch.isLogGood.mockImplementation(({ attempt }) => attempt.id === 'b' || isGoodUntilAsked());
    }
    await queueSends({ ...batch, selected: [first, choice('b')] });
    expect([posted(), batch.onSkipped.mock.calls]).toEqual([[['log-b', false]], [['a', 'other']]]);
    expect(first.log.settle).not.toHaveBeenCalled();
    expect(phone.make).toHaveBeenCalledTimes(when === 'before' ? 1 : 2);
  });

  it('is looked up before the video is, which can be filed under another one while the server answers', async () => {
    const { batch, rows } = setup();
    batch.isLogStillGood.mockImplementation(async ({ attempt: { id } }) => {
      rows.set(id, { ...video(id), tickUuid: 'elsewhere' });
      return true;
    });
    await queueSends({ ...batch, selected: [choice('a')] });
    expect(phone.queue).not.toHaveBeenCalled();
  });

  it.each([
    ['another log', 'elsewhere', 0],
    ['the log they approved', 'log-a', 1],
  ])('was approved, so a video that is filed under %s meanwhile is posted %#', async (_what, tickUuid, times) => {
    const { batch, rows } = setup();
    rows.set('a', { ...video('a'), tickUuid });
    await queueSends({ ...batch, selected: [choice('a')] });
    expect(phone.queue).toHaveBeenCalledTimes(times);
  });
});
