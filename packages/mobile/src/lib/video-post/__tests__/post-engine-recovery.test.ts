import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectionLost,
  fakeDisk,
  MB,
  PART,
  PART_MS,
  Refused,
  restart,
  settle,
  signedIn,
  wait,
  type FakeApp,
} from './fake-phone';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the app is closed during an upload', () => {
  it('sends only what is missing', async () => {
    const before = signedIn({ systemCarriesOn: false });
    const id = await before.engine.post(before.pick(40 * MB));
    // Two parts landed, two are halfway.
    await wait(PART_MS * 1.5);
    const app = restart(before, { systemCarriesOn: false });
    expect(app.percent(id)).toBeGreaterThanOrEqual(40);
    await settle();
    expect([...app.sending.keys()]).toEqual([`${id}-3`, `${id}-4`]);
    await wait(PART_MS * 2);
    expect(app.status(id)).toBe('almost-live');
    expect(app.server.rows.size).toBe(1);
  });

  it('still knows the board in the video', async () => {
    const before = signedIn({ systemCarriesOn: false });
    await before.engine.post(before.pick(40 * MB, { boardUuid: 'board-1' }));
    await settle();
    restart(before, { systemCarriesOn: false });
    await settle();
    expect(new Set(before.server.boards)).toEqual(new Set(['board-1']));
    expect(before.server.boards.length).toBeGreaterThan(1);
  });

  it('first lets an iPhone finish what it was given', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick(40 * MB));
    await settle();
    const app = restart(before);
    // The system still sends them, one every ten seconds.
    [1, 2, 3, 4, 5].forEach((part) => {
      setTimeout(() => app.server.receive(`https://parts/${id}/${part}?0`), part * 10_000);
    });
    await wait(31_000);
    expect(app.sending.size).toBe(0);
    expect(app.percent(id)).toBe(60);
    await wait(30_000);
    expect(app.status(id)).toBe('almost-live');
    expect(app.mostAtOnce).toBe(0);
  });

  it('sends them again when the iPhone was not sending them any more', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick(40 * MB));
    await settle();
    const app = restart(before);
    await wait(14_000);
    expect(app.sending.size).toBe(0);
    await wait(1_500);
    // Two of the five, to find out.
    expect([...app.sending.keys()]).toEqual([`${id}-4`, `${id}-5`]);
    await wait(2_000);
    expect(app.status(id)).toBe('almost-live');
  });

  it('does not send everything twice when the iPhone is only slow', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick(80 * MB));
    await settle();
    const app = restart(before);
    const receive = vi.spyOn(app.server, 'receive');
    // Ten parts at once over a slow connection: nothing for a while, and then one after the other.
    Array.from({ length: 10 }, (_, at) =>
      setTimeout(() => app.server.receive(`https://parts/${id}/${at + 1}?0`), 15_500 + at * 3_000),
    );
    await wait(60_000);
    expect(app.status(id)).toBe('almost-live');
    expect(app.mostAtOnce).toBe(2);
    expect(receive).toHaveBeenCalledTimes(12);
  });

  it('asks the server what the iPhone sent before it asks about mobile data', async () => {
    const wifi = signedIn();
    const id = await wifi.engine.post(wifi.pick(80 * MB));
    await settle();
    const nothing = restart(wifi, { phone: { metered: true } });
    await wait(60_000);
    expect(nothing.mostAtOnce).toBe(0);
    expect(nothing.status(id)).toBe('mobile-data-question');

    // The next time it did get nearly everything across.
    [1, 2, 3, 4, 5, 6, 7, 8].forEach((part) => nothing.server.rows.get(id)?.parts.add(part));
    const nearlyAll = restart(nothing, { phone: { metered: true } });
    await wait(20_000);
    expect(nearlyAll.status(id)).toBe('almost-live');
  });

  it('is not stopped by a phone that is only full of its own parts', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick(40 * MB));
    await settle();
    expect(before.disk.parts.size).toBe(5);
    before.disk.free = 5 * PART;
    const app = restart(before);
    await wait(20_000);
    expect(app.status(id)).toBe('almost-live');
  });

  it('checks on one that was almost live', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick());
    await wait(PART_MS);
    before.server.finish(id, { state: 'READY', failure: null });
    const app = restart(before);
    expect(app.status(id)).toBe('almost-live');
    await settle();
    expect(app.status(id)).toBe('live');
  });

  it('goes on after a copy that was finished, and gives up on one that was not', async () => {
    const before = signedIn({ phone: { online: false } });
    before.copy = () => new Promise(() => {});
    void before.engine.post(before.pick());
    void before.engine.post(before.pick());
    const [whole, half] = before.engine.getState().posts.map(({ id }) => id);
    before.disk.kept.set(`alex/${whole}.mp4`, 30 * MB);
    before.disk.kept.set(`alex/${half}.mp4`, 12 * MB);
    const app = restart(before);
    await wait(PART_MS);
    expect(app.status(whole)).toBe('almost-live');
    expect(app.view(half)?.status).toEqual({ kind: 'failed', reason: 'file-gone', canTryAgain: false });
  });

  it('sweeps up videos and parts that nothing names any more', async () => {
    const disk = fakeDisk();
    disk.records.set('alex', '[]');
    disk.kept.set('alex/old.mp4', MB);
    disk.parts.set('old-1', PART);
    const app = signedIn({ disk });
    expect(disk.kept.size + disk.parts.size).toBe(0);
    expect(disk.records.size).toBe(0);
    expect(app.watchers.size).toBe(0);
  });

  it('touches nothing for a climber without videos', () => {
    const app = signedIn();
    expect(app.watchers.size).toBe(0);
    expect(app.disk.records.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('answers that get lost', () => {
  it('asks again with the same id when the first answer never came', async () => {
    const app = signedIn();
    app.server.trouble = ['lose the reply'];
    const id = await app.engine.post(app.pick());
    await wait(1_000 + PART_MS);
    expect(app.server.asked).toEqual([id, id]);
    expect(app.server.rows.size).toBe(1);
    expect(app.status(id)).toBe('almost-live');
  });

  it('does not send a part again whose answer never came', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const id = await app.engine.post(app.pick(16 * MB));
    app.partTrouble = ['lose the reply'];
    const receive = vi.spyOn(app.server, 'receive');
    await wait(PART_MS + 1_000 + PART_MS);
    expect(app.status(id)).toBe('almost-live');
    expect(receive).toHaveBeenCalledTimes(2);
  });

  it('never shows a lower percentage', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const seen: number[] = [];
    const id = await app.engine.post(app.pick(64 * MB));
    app.engine.subscribe(() => seen.push(app.percent(id) ?? 0));
    await wait(PART_MS * 1.6);
    app.partTrouble = [connectionLost(), connectionLost()];
    await wait(PART_MS * 8);
    expect(app.status(id)).toBe('almost-live');
    expect(seen.length).toBeGreaterThan(8);
    expect(seen).toEqual(seen.toSorted((left, right) => left - right));
  });
});

describe('links that ran out', () => {
  it('gets fresh ones and goes on where it was', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const id = await app.engine.post(app.pick(32 * MB));
    await wait(PART_MS);
    app.server.expireLinks();
    await wait(PART_MS);
    expect(app.server.rows.get(id)?.parts.size).toBe(2);
    await wait(1_000 + PART_MS);
    expect(app.status(id)).toBe('almost-live');
    expect(app.server.asked).toEqual([id, id]);
  });
});

describe('a connection that keeps dropping', () => {
  const dropEverything = (app: FakeApp) => {
    app.partTrouble = Array.from({ length: 500 }, connectionLost);
  };

  it('says it paused, then gives up and says so', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    dropEverything(app);
    await wait(PART_MS + 500);
    expect(app.status(id)).toBe('uploading');
    await wait(PART_MS + 1_500);
    expect(app.status(id)).toBe('paused');
    await wait(180_000);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'kept-dropping', canTryAgain: true });
    expect(app.reported).toHaveLength(1);

    app.partTrouble = [];
    expect(app.engine.tryAgain(id)).toBe(id);
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });

  it('never gives up while parts still land', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const id = await app.engine.post(app.pick(160 * MB));
    // Every other part is lost.
    app.partTrouble = Array.from({ length: 40 }, () => [connectionLost(), 'lose the reply' as const]).flat();
    await wait(120_000);
    expect(app.status(id)).toBe('almost-live');
  });

  it('never gives up while nobody is looking', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    dropEverything(app);
    app.setPhone({ front: false });
    await wait(600_000);
    expect(app.view(id)?.status.kind).not.toBe('failed');
    app.partTrouble = [];
    app.setPhone({ front: true });
    await wait(2 * PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });

  it('gets another go when the app is opened again', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick());
    dropEverything(before);
    await wait(300_000);
    expect(before.status(id)).toBe('failed');
    const app = restart(before);
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });
});

describe('the copy on the phone is gone', () => {
  it('says so, and offers no second try', async () => {
    const before = signedIn({ phone: { online: false } });
    const id = await before.engine.post(before.pick());
    before.disk.kept.clear();
    const app = restart(before);
    await settle();
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'file-gone', canTryAgain: false });
    expect(app.engine.tryAgain(id)).toBe(id);
    expect(app.status(id)).toBe('failed');
    expect(app.server.asked).toEqual([]);
  });

  it('does not matter once every part landed', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick());
    await wait(PART_MS);
    before.disk.kept.clear();
    before.server.finish(id, { state: 'READY', failure: null });
    const app = restart(before);
    await settle();
    expect(app.status(id)).toBe('live');
  });
});

describe('what the server decides', () => {
  it.each([
    ['too-long', false],
    ['unreadable', false],
    ['timeout', false],
    ['internal', true],
  ] as const)('shows a video that failed as %s', async (failure, canTryAgain) => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(id, { state: 'FAILED', failure });
    await wait(4_000);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: failure, canTryAgain });
  });

  it('says why it failed while the lists of videos are turned off', async () => {
    const app = signedIn();
    vi.spyOn(app.server, 'find').mockResolvedValue(null);
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(id, { state: 'FAILED', failure: 'unreadable' });
    await wait(60_000);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'unreadable', canTryAgain: false });
  });

  it('starts again under a new id when the old one is used up, and deletes the old one', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(id, { state: 'FAILED', failure: 'internal' });
    await wait(4_000);
    const newId = app.engine.tryAgain(id);
    expect(newId).not.toBe(id);
    expect(app.view(id)).toBeNull();
    await wait(PART_MS);
    expect(app.status(newId)).toBe('almost-live');
    expect(app.server.removed).toEqual([id]);
    // Both posts used the same copy, and the new one still needs it.
    expect(app.disk.kept.size).toBe(1);
  });

  it('starts over by itself when the parts came in too slowly, once', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick());
    await wait(PART_MS / 2);
    // The phone was off for days.
    before.server.finish(id, { state: 'FAILED', failure: 'expired' });
    const app = restart(before);
    await wait(4_000 + PART_MS);
    expect(app.view(id)).toBeNull();
    const [again] = app.views.onClimb('kilter', 'climb-1');
    expect(again.status).toEqual({ kind: 'almost-live' });
    expect(app.server.removed).toEqual([id]);
    expect(app.disk.kept.size).toBe(1);

    app.server.finish(again.id, { state: 'FAILED', failure: 'expired' });
    await wait(4_000);
    expect(app.view(again.id)?.status).toEqual({ kind: 'failed', reason: 'expired', canTryAgain: true });

    // Whatever knows it by an older id can still find it, also after a restart.
    const last = app.engine.tryAgain(again.id);
    const earlier = (engine: typeof app.engine) => engine.getState().posts.find((post) => post.id === last)?.earlierIds;
    expect(earlier(app.engine)).toEqual([id, again.id]);
    expect(earlier(restart(app).engine)).toEqual([id, again.id]);
  });

  it('can still send a video that the server cleared away before all of it was there', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick());
    await wait(PART_MS / 2);
    // Closed for more than a week.
    before.server.rows.delete(id);
    before.server.removed.push(id);
    const app = restart(before);
    await wait(4_000 + PART_MS);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'expired', canTryAgain: true });
    const newId = app.engine.tryAgain(id);
    await wait(PART_MS);
    expect(app.status(newId)).toBe('almost-live');
  });

  it('says it was deleted when there is no copy left to send', async () => {
    const before = signedIn();
    const id = await before.engine.post(before.pick());
    await wait(PART_MS / 2);
    before.server.rows.delete(id);
    before.server.removed.push(id);
    before.disk.kept.clear();
    const app = restart(before);
    await wait(4_000 + PART_MS);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'removed', canTryAgain: false });
  });

  it('says that it ran out of time when there is no copy left to start over with', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.disk.kept.clear();
    app.server.finish(id, { state: 'FAILED', failure: 'expired' });
    await wait(4_000);
    expect(app.view(id)?.status).toMatchObject({ kind: 'failed', reason: 'expired' });
  });

  it.each(['unavailable', 'rules'] as const)(
    'tries one refused for "%s" again when the app is opened',
    async (reason) => {
      const before = signedIn();
      before.server.trouble = [new Refused({ kind: 'refused', reason })];
      const id = await before.engine.post(before.pick());
      await settle();
      expect(before.view(id)?.status).toEqual({ kind: 'failed', reason, canTryAgain: true });
      const app = restart(before);
      await wait(PART_MS);
      expect(app.status(id)).toBe('almost-live');
    },
  );

  it.each(['uploading', 'processing'] as const)('keeps a legacy post refused while %s', async (stage) => {
    const before = signedIn({ phone: { online: stage === 'processing' } });
    const id = await before.engine.post(before.pick());
    await wait(PART_MS);
    const [queued] = before.engine.getState().posts;
    expect(queued.stage.kind).toBe(stage);
    // This copy was queued before the public sharing notice.
    before.disk.records.set(queued.owner, JSON.stringify([{ ...queued, confirmPublicBeta: undefined }]));
    before.server.finish(id, { state: 'UPLOADING', failure: null });
    const refused = new Refused({ kind: 'refused', reason: 'public-confirmation' });
    before.server.trouble = [refused];
    const app = restart(before);
    await settle();
    const failed = { kind: 'failed', reason: 'public-confirmation', canTryAgain: false };
    expect(app.view(id)?.status).toEqual(failed);
    const requests = app.server.asked.length;
    const reopened = restart(app);
    reopened.engine.tryAgain(id);
    await wait(60_000);
    expect(reopened.view(id)?.status).toEqual(failed);
    expect(reopened.engine.getState().posts[0]).not.toHaveProperty('confirmPublicBeta');
    expect(reopened.server.asked).toHaveLength(requests);
    expect(reopened.disk.kept.size).toBe(1);

    // A failed delete still needs a positive reply before the app can forget it.
    reopened.server.removeTrouble = [refused];
    reopened.engine.discard(id);
    await wait(10_000);
    expect(reopened.server.removed).toEqual([id]);
  });

  it('leaves it at that for an account that may not post', async () => {
    const before = signedIn();
    before.server.trouble = [new Refused({ kind: 'refused', reason: 'stopped' })];
    const id = await before.engine.post(before.pick());
    await settle();
    const app = restart(before);
    await wait(PART_MS);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'stopped', canTryAgain: false });
  });

  it('waits as long as the server asks, without counting it', async () => {
    const app = signedIn();
    app.server.trouble = Array.from({ length: 20 }, () => new Refused({ kind: 'later', ms: 60_000 }));
    const id = await app.engine.post(app.pick());
    await wait(59_000);
    expect(app.server.asked).toHaveLength(1);
    expect(app.status(id)).toBe('paused');
    await wait(19 * 60_000 + 2_000);
    expect(app.status(id)).toBe('almost-live');
  });

  it('goes back to sending when parts turn out to be missing', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.rows.get(id)?.parts.delete(2);
    app.server.finish(id, { state: 'UPLOADING', failure: null });
    await wait(4_000);
    expect([...app.sending.keys()]).toEqual([`${id}-2`]);
    expect(app.percent(id)).toBe(99);
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });
});

describe('a phone that is nearly full', () => {
  it('sends the parts in turns', async () => {
    const app = signedIn();
    app.disk.free = 2 * PART;
    const id = await app.engine.post(app.pick(48 * MB));
    await wait(PART_MS / 2);
    expect(app.mostAtOnce).toBe(2);
    expect(app.view(id)?.status).toMatchObject({ safeToLeave: false });
    await wait(PART_MS * 3);
    expect(app.status(id)).toBe('almost-live');
  });

  it('says so when not even one part fits', async () => {
    const app = signedIn();
    app.disk.free = PART - 1;
    const id = await app.engine.post(app.pick());
    await settle();
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'phone-full', canTryAgain: true });
  });
});
