import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whilePostsRest } from '../post-engine';
import {
  connectionLost,
  fakeDisk,
  fakeServer,
  MB,
  PART,
  PART_MS,
  Refused,
  settle,
  startApp,
  wait,
  type FakeApp,
} from './fake-phone';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function signedIn(options?: Parameters<typeof startApp>[0], owner = 'alex'): FakeApp {
  const app = startApp(options);
  app.signIn(owner);
  return app;
}
function clear({ disk }: FakeApp) {
  disk.kept.clear();
  disk.parts.clear();
  disk.records.clear();
}
/** Closed by the phone, and opened again. */
function restart(app: FakeApp, options?: Parameters<typeof startApp>[0]): FakeApp {
  app.close();
  return signedIn({ disk: app.disk, server: app.server, ...options });
}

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
    await wait(2_000);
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
    ['expired', true],
    ['internal', true],
  ] as const)('shows a video that failed as %s', async (failure, canTryAgain) => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(id, { state: 'FAILED', failure });
    await wait(4_000);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: failure, canTryAgain });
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

describe('accounts', () => {
  it('stops at sign-out and goes on when the same account is back', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const id = await app.engine.post(app.pick(40 * MB));
    await wait(PART_MS * 1.5);
    app.signIn(null);
    expect(app.sending.size).toBe(0);
    expect(app.view(id)).toBeNull();
    expect(app.watchers.size).toBe(0);
    await wait(600_000);
    expect(app.server.asked).toEqual([id]);
    app.signIn('alex');
    await wait(PART_MS * 2);
    expect(app.status(id)).toBe('almost-live');
  });

  it('never shows or sends a video to another account', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    app.signIn('kim');
    expect(app.engine.getState().posts).toEqual([]);
    expect(app.sending.size).toBe(0);
    const theirs = await app.engine.post(app.pick());
    await wait(PART_MS);
    expect(app.server.asked).toEqual([id, theirs]);
    expect(app.server.rows.get(theirs)?.owner).toBe('kim');
    expect(app.server.rows.get(id)?.parts.size).toBe(0);
  });

  it('asks for nothing once the token belongs to somebody else', async () => {
    const app = signedIn({ phone: { online: false } });
    const id = await app.engine.post(app.pick());
    await settle();
    // The token changed, and the queue has not heard yet.
    app.signedIn = 'kim';
    app.setPhone({ online: true });
    await wait(29_000);
    expect(app.server.asked).toEqual([]);
    app.signedIn = 'alex';
    await wait(1_000 + PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });

  it('takes everything off the phone at a real sign-out', async () => {
    const app = signedIn();
    await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    whilePostsRest(() => clear(app));
    app.signIn(null);
    await wait(600_000);
    const { records, kept, parts } = app.disk;
    expect(records.size + kept.size + parts.size).toBe(0);
    app.signIn('alex');
    expect(app.engine.getState().posts).toEqual([]);
  });

  it('leaves no copy behind when the climber signs out during it', async () => {
    const app = signedIn();
    let copied = () => {};
    app.copy = () => new Promise((resolve) => (copied = resolve));
    const posting = app.engine.post(app.pick());
    whilePostsRest(() => clear(app));
    app.signIn(null);
    copied();
    await posting;
    expect(app.disk.kept.size).toBe(0);
    expect(app.server.asked).toEqual([]);
  });

  it('leaves out a saved video that names another account', () => {
    const disk = fakeDisk();
    const first = signedIn({ disk, phone: { online: false } });
    void first.engine.post(first.pick());
    disk.records.set('kim', disk.records.get('alex') ?? '');
    const app = signedIn({ disk }, 'kim');
    expect(app.engine.getState().posts).toEqual([]);
  });
});

describe('two engines', () => {
  it('never run at once', async () => {
    const disk = fakeDisk();
    const server = fakeServer();
    const old = signedIn({ disk, server });
    const id = await old.engine.post(old.pick());
    await wait(PART_MS / 2);
    const app = signedIn({ disk, server });
    expect(old.sending.size).toBe(0);
    expect(old.engine.getState().posts).toEqual([]);
    await wait(15_000 + PART_MS);
    expect(app.status(id)).toBe('almost-live');
    expect(server.asked).toEqual([id, id, id]);
  });
});
