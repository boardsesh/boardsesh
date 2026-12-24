import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeBackVideoPosts, videosLeftToSend, whilePostsRest } from '../posts-at-work';
import { forgetAccounts } from '../saved-posts';
import { connectionLost, fakeDisk, fakeServer, MB, PART_MS, settle, signedIn, wait, type FakeApp } from './fake-phone';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** What `clearVideoPosts` does, on this phone. */
const clear = (app: FakeApp, keep: string | null = null) => whilePostsRest(() => forgetAccounts(app.io, keep), keep);

/** A sign-out the climber asked for, in the order the app does it. */
async function signOut(app: FakeApp) {
  await takeBackVideoPosts();
  app.signedIn = null;
  clear(app);
  app.engine.setOwner(null);
}
const filesLeft = ({ disk }: FakeApp) => [...disk.kept.keys(), ...disk.parts.keys()];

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

  it('leaves no copy behind when the climber signs out during it', async () => {
    const app = signedIn();
    let copied = () => {};
    app.copy = () => new Promise((resolve) => (copied = resolve));
    const posting = app.engine.post(app.pick());
    clear(app);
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

describe('a sign-out', () => {
  it('deletes what is not live yet, here and on the server, while the account still can', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick(80 * MB));
    const second = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    expect(videosLeftToSend()).toBe(2);
    await signOut(app);
    expect(app.server.removed).toEqual([id]);
    expect(app.server.asked).not.toContain(second);
    expect(filesLeft(app)).toEqual([]);
    expect(app.disk.records.size).toBe(0);
    app.signIn('alex');
    expect(app.engine.getState().posts).toEqual([]);
  });

  it('remembers a delete that did not get through, for when the account is back', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    app.server.removeTrouble = [connectionLost()];
    await signOut(app);
    expect(app.server.removed).toEqual([]);
    expect(filesLeft(app)).toEqual([]);
    await wait(600_000);
    expect(app.server.removed).toEqual([]);
    app.signIn('alex');
    await settle();
    expect(app.server.removed).toEqual([id]);
    expect(app.engine.getState().posts).toEqual([]);
  });

  it('does not wait longer than three seconds for the server', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    vi.spyOn(app.server, 'remove').mockImplementation(() => new Promise(() => {}));
    const gone = vi.fn();
    void signOut(app).then(gone);
    await wait(2_900);
    expect(gone).not.toHaveBeenCalled();
    await wait(100);
    expect(gone).toHaveBeenCalled();
    expect(app.disk.records.get('alex')).toContain(id);
  });

  it('waits for nothing without a signal, or without a video', async () => {
    const app = signedIn({ phone: { online: false } });
    await takeBackVideoPosts();
    const id = await app.engine.post(app.pick());
    await settle();
    app.engine.discard(id);
    await takeBackVideoPosts();
    app.signIn(null);
    await takeBackVideoPosts();
    expect(videosLeftToSend()).toBe(0);
    expect(app.server.asked).toEqual([]);
  });

  it('lets a video go live that needs this phone no more', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
    expect(videosLeftToSend()).toBe(0);
    await signOut(app);
    expect(app.server.removed).toEqual([]);
    expect(app.server.rows.has(id)).toBe(true);
    expect(filesLeft(app)).toEqual([]);
  });

  it('leaves no part behind that was being written', async () => {
    const app = signedIn();
    let written = () => {};
    app.cut = () => new Promise((resolve) => (written = resolve));
    await app.engine.post(app.pick());
    await settle();
    app.signIn(null);
    written();
    await settle();
    expect(app.disk.parts.size).toBe(0);
  });
});

describe('the next account on this phone', () => {
  /** Alex's session ran out with a video halfway, another one taken back, and no signal to say so. */
  async function leftByAlex() {
    const app = signedIn();
    const taken = await app.engine.post(app.pick());
    await settle();
    const halfway = await app.engine.post(app.pick());
    app.server.removeTrouble = [connectionLost()];
    app.engine.discard(taken);
    await wait(PART_MS / 2);
    app.setPhone({ online: false });
    app.signIn(null);
    expect(filesLeft(app).length).toBeGreaterThan(0);
    return { app, taken, halfway };
  }

  it('removes the videos of the one before, and keeps what the server has to hear', async () => {
    const { app, taken, halfway } = await leftByAlex();
    app.signIn('kim');
    await settle();
    expect(filesLeft(app)).toEqual([]);
    expect(app.disk.records.get('alex')).toContain(taken);
    expect(app.disk.records.get('alex')).not.toContain(halfway);
    app.setPhone({ online: true });
    app.signIn('alex');
    await settle();
    expect(app.server.removed).toEqual([taken]);
  });

  it('removes nothing while the token still belongs to the one before', async () => {
    const { app, halfway } = await leftByAlex();
    app.signedIn = 'alex';
    app.engine.setOwner('kim');
    await settle();
    expect(app.disk.kept.has(`alex/${halfway}.mp4`)).toBe(true);
    expect(app.disk.records.get('alex')).toContain(halfway);
  });

  it('keeps its own upload when the check for the one before comes late', async () => {
    const { app } = await leftByAlex();
    app.setPhone({ online: true });
    app.signIn('kim');
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    clear(app, 'kim');
    expect(app.percent(id)).toBe(50);
    expect(filesLeft(app).every((name) => name.includes(id))).toBe(true);
    await wait(PART_MS / 2);
    expect(app.status(id)).toBe('almost-live');
    expect(app.server.asked.filter((asked) => asked === id)).toHaveLength(1);
  });
});

describe('a list from a newer version', () => {
  it('stays, with its videos, and does not get in the way', async () => {
    const disk = fakeDisk();
    const newer = {
      version: 2,
      id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      owner: 'alex',
      file: 'newer.mp4',
      sound: 'off',
    };
    disk.records.set('alex', JSON.stringify([newer]));
    disk.kept.set('alex/newer.mp4', MB);
    disk.kept.set('alex/stray.mp4', MB);
    const app = signedIn({ disk });
    expect(app.engine.getState().posts).toEqual([]);
    expect([...disk.kept.keys()]).toEqual(['alex/newer.mp4']);

    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(id, { state: 'READY', failure: null });
    await wait(4_000 + 601_000);
    expect(app.view(id)).toBeNull();
    expect(JSON.parse(disk.records.get('alex') ?? '')).toEqual([newer]);
    expect([...disk.kept.keys()]).toEqual(['alex/newer.mp4']);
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
    await wait(15_000 + 2 * PART_MS);
    expect(app.status(id)).toBe('almost-live');
    // Once by the old one. The new one asks, waits, and asks before and after it sent two parts itself.
    expect(server.asked).toEqual([id, id, id, id]);
  });
});
