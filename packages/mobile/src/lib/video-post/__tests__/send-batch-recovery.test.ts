import { afterEach, expect, it, vi } from 'vitest';
import { choice, video } from './approved-send';
import { MB, PART_MS, settle, signedIn, wait } from './fake-phone';
import { exported, phone, setup } from './send-batch-harness';
import { queueSends, type QueuedSend } from '../send-batch';
import { reelPlan } from '../reel-plan';

afterEach(() => {
  vi.useRealTimers();
});

it('recovers only the approved cuts when the phone restarts before a batch uploads', async () => {
  vi.useFakeTimers();
  const { batch, rows } = setup();
  const owner = batch.archive.owner;
  // The engine and disk format are real. Only phone I/O and the server are simulated.
  const app = signedIn({ phone: { online: false } }, owner);
  phone.queue.mockReset().mockImplementation(app.engine.post);
  phone.byId.mockImplementation(app.views.byId);
  phone.local.mockImplementation(app.views.onClimb);
  phone.make.mockImplementation(async (clip) => {
    const cut = await exported(clip);
    app.disk.picked.set(cut.uri, 5 * MB);
    return { ...cut, release: () => app.disk.picked.delete(cut.uri) };
  });
  const selected = Array.from({ length: 50 }, (_, index) => {
    const id = String(index);
    const entry = choice(id);
    rows.set(id, entry.attempt);
    if (index % 2 === 0) {
      const save = entry.log.settle;
      entry.log = {
        ...entry.log,
        uuid: null,
        settle: async (boardUuid) => {
          if (index === 12) {
            rows.set(id, { ...video(id), outcome: 'try' });
          }
          if (index === 44) {
            rows.set(id, { ...video(id), endMs: 9000 });
          }
          return save(boardUuid);
        },
      };
    }
    return entry;
  });
  const receipts: QueuedSend[] = [];
  await queueSends({ ...batch, selected, onQueued: (item) => receipts.push(item) });
  expect(batch.onLogSaved).toHaveBeenCalledTimes(25);
  expect(batch.onSkipped.mock.calls).toEqual([
    ['12', 'other'],
    ['44', 'other'],
  ]);
  expect(receipts).toHaveLength(48);
  expect(app.disk.picked.size).toBe(0);
  expect(app.disk.kept.size).toBe(48);
  expect(app.server.asked).toEqual([]);

  app.close();
  const resumed = signedIn({ disk: app.disk, server: app.server }, owner);
  await settle();
  for (const { attempt, postId, queueUri } of receipts) {
    const post = resumed.view(postId);
    expect(post?.uri).toBe(queueUri);
    expect(post).toMatchObject({
      climb: { uuid: attempt.climbUuid },
      logUuid: 'log-' + attempt.id,
      isCut: true,
      clipMs: 7000,
      edit: { muted: true, trim: { startMs: 0, endMs: 7000 } },
    });
    if (!post) {
      throw new Error('Missing queued cut');
    }
    expect(reelPlan(post, { canCut: true, isIphone: true })).toEqual({ cut: true, fit: 'ok', extra: 'none' });
  }
  await wait(PART_MS * 50);
  expect(resumed.server.asked.toSorted()).toEqual(receipts.map(({ postId }) => postId).toSorted());
  for (const { postId } of receipts) {
    expect(resumed.status(postId)).toBe('almost-live');
  }
  expect(resumed.reported).toEqual([]);
  resumed.close();
});
