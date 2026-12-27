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
  for (const { attempt, postId } of receipts) {
    const post = resumed.view(postId);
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
    expect(reelPlan(post, { canCut: true, isIphone: true })).toEqual({ cut: true, fit: 'ok' });
  }
  await wait(PART_MS * 50);
  expect(resumed.server.asked.toSorted()).toEqual(receipts.map(({ postId }) => postId).toSorted());
  for (const { postId } of receipts) {
    expect(resumed.status(postId)).toBe('almost-live');
  }
  expect(resumed.reported).toEqual([]);
  resumed.close();
});

it.each([true, false])(
  'holds small and large exports for Wi-Fi across restart (background uploads %s)',
  async (systemCarriesOn) => {
    vi.useFakeTimers();
    const { batch } = setup();
    const owner = batch.archive.owner;
    const phoneState = { metered: true };
    const app = signedIn({ systemCarriesOn, phone: phoneState }, owner);
    phone.queue.mockReset().mockImplementation(app.engine.post);
    phone.make.mockImplementation(async (clip) => {
      const cut = await exported(clip);
      // Leave Wi-Fi during the first cut. The second gets the mobile size limit.
      app.disk.picked.set(cut.uri, clip.isMetered ? 32 * MB : 200_000_000);
      return cut;
    });
    await queueSends({ ...batch, isMetered: async () => phone.make.mock.calls.length > 0, waitForWifi: true });
    await wait(60_000);
    expect(batch.onQueued).toHaveBeenCalledTimes(2);
    expect([...app.disk.kept.values()]).toEqual([200_000_000, 32 * MB]);
    expect(app.server.asked).toEqual([]);
    const ids = app.engine.getState().posts.map(({ id }) => id);
    expect(ids.map(app.status)).toEqual(['waiting-for-wifi', 'waiting-for-wifi']);
    app.close();

    const resumed = signedIn({ systemCarriesOn, disk: app.disk, server: app.server, phone: phoneState }, owner);
    await wait(60_000);
    expect(resumed.server.asked).toEqual([]);
    resumed.setPhone({ metered: false });
    await settle();
    expect(resumed.sending.size).toBe(2);
    expect([...resumed.sending.values()].every(({ alone }) => !alone)).toBe(true);
    resumed.setPhone({ metered: true });
    await settle();
    expect(resumed.sending.size).toBe(0);
    expect(ids.map(resumed.status)).toEqual(['waiting-for-wifi', 'waiting-for-wifi']);
    resumed.setPhone({ metered: false });
    await wait(PART_MS * 30);
    expect(ids.map(resumed.status)).toEqual(['almost-live', 'almost-live']);
    resumed.close();
  },
);
