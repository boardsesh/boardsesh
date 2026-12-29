import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { networkFor } from '../native-upload';
import { fakeServer, MB, PART, PART_MS, restart, settle, signedIn, wait, type FakeApp } from './fake-phone';
import { fakeUploader, type FakeUploader } from './fake-uploader';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const HOUR = 60 * 60_000;

function phoneWith(options: Parameters<typeof signedIn>[0] = {}) {
  const server = fakeServer();
  const uploader = fakeUploader(server);
  return { server, uploader, app: signedIn({ server, uploader, ...options }) };
}

/** 30 MB: four parts. */
async function postOne(app: FakeApp, bytes = 30 * MB): Promise<string> {
  const id = await app.engine.post(app.pick(bytes));
  await settle();
  return id;
}
const lastHandover = ({ handovers }: FakeUploader) => handovers.at(-1)?.parts.map(({ number }) => number);
/** Ready on the server, and looked at by the app. */
async function goLive(app: FakeApp, id: string) {
  app.server.finish(id, { state: 'READY', failure: null });
  await wait(60_000);
}

describe('a video the native side sends', () => {
  it('is handed over whole, and JavaScript sends nothing itself', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    expect(uploader.handovers).toHaveLength(1);
    expect(uploader.handovers[0]).toMatchObject({ id, partSize: PART, network: 'any' });
    expect(uploader.handovers[0]?.expiresAt).toBe(Date.now() + 24 * HOUR - 10 * 60_000);
    expect(app.engine.getState().sending).toEqual({ id, allHandedOver: true });
    expect([app.sending.size, app.disk.parts.size]).toEqual([0, 0]);
    uploader.send(id, 1);
    expect(app.percent(id)).toBe(26);
    uploader.send(id);
    await goLive(app, id);
    expect(app.status(id)).toBe('live');
    expect(server.asked).toEqual([id]);
    expect(uploader.ledgers.size).toBe(0);
  });

  it('counts bytes on their way, but only landed ones as landed', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    uploader.change(id, { landed: new Set([1]), inTheAir: 15 * MB - PART });
    expect(app.percent(id)).toBe(50);
    expect(app.engine.getState().posts[0]?.landed).toBe(PART);
  });

  it('is still told it needs the app while the phone gave it nothing to run in', async () => {
    const { app, uploader } = phoneWith();
    uploader.phone.goesOnAlone = false;
    const id = await postOne(app);
    expect(app.engine.getState().sending).toEqual({ id, allHandedOver: false });
  });
});

describe('the app closed', () => {
  it('after some of the parts: the native side sends the rest, and the next start shows it posted', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 2);
    app.close();
    uploader.send(id);
    server.finish(id, { state: 'READY', failure: null });
    const again = restart(app);
    await wait(10_000);
    expect(again.status(id)).toBe('live');
    expect(uploader.handovers).toHaveLength(1);
    expect(uploader.ledgers.size).toBe(0);
  });

  it('and the uploads stopped with it: the next start hands over only what is missing', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 2);
    const again = restart(app);
    await settle();
    expect(lastHandover(uploader)).toEqual([3, 4]);
    uploader.send(id);
    await goLive(again, id);
    expect(again.status(id)).toBe('live');
  });

  it('after the last part and before the app heard: the server put it together by itself', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    app.close();
    uploader.send(id);
    const again = restart(app);
    await settle();
    expect(server.rows.get(id)?.result.state).toBe('PROCESSING');
    expect(uploader.handovers).toHaveLength(1);
    await goLive(again, id);
    expect(again.status(id)).toBe('live');
  });

  it('in the middle of the first question: the next start asks again with the same id', async () => {
    const { app, uploader, server } = phoneWith();
    server.trouble.push('lose the reply');
    const id = await postOne(app);
    expect(uploader.handovers).toHaveLength(0);
    restart(app);
    await settle();
    expect(server.rows.size).toBe(1);
    expect(lastHandover(uploader)).toEqual([1, 2, 3, 4]);
    expect(server.asked).toEqual([id, id]);
  });
});

describe('the ledger and the server disagree', () => {
  it('sends a part again that only the ledger has', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 3);
    app.close();
    server.rows.get(id)?.parts.delete(2);
    const again = restart(app);
    await settle();
    expect(uploader.handovers.at(-1)?.parts.map(({ number, isLost }) => [number, isLost])).toEqual([
      [2, true],
      [4, false],
    ]);
    uploader.send(id);
    await goLive(again, id);
    expect(again.status(id)).toBe('live');
  });

  it('does not send a part that only the server has', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 1);
    app.close();
    server.rows.get(id)?.parts.add(2);
    restart(app);
    await settle();
    expect(lastHandover(uploader)).toEqual([3, 4]);
  });

  it('starts from the server when the ledger is gone', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 2);
    app.close();
    uploader.ledgers.clear();
    const again = restart(app);
    await settle();
    expect(uploader.handovers.at(-1)?.parts.map(({ number, isLost }) => [number, isLost])).toEqual([
      [3, false],
      [4, false],
    ]);
    uploader.send(id);
    await goLive(again, id);
    expect(again.status(id)).toBe('live');
  });
});

describe('links that ran out', () => {
  it('are replaced at the next start, and what landed stays', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 2);
    app.close();
    server.expireLinks();
    uploader.change(id, { trouble: 'expired' });
    const again = restart(app);
    await settle();
    expect(lastHandover(uploader)).toEqual([3, 4]);
    uploader.send(id);
    await goLive(again, id);
    expect(again.status(id)).toBe('live');
  });

  it('are replaced at once while the app is there', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    server.expireLinks();
    uploader.send(id, 1);
    await wait(1_000);
    expect(uploader.handovers).toHaveLength(2);
    uploader.send(id);
    await goLive(app, id);
    expect(app.status(id)).toBe('live');
  });
});

describe('what stops it', () => {
  it('fails with the reason that the native side gives', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    uploader.change(id, { trouble: 'phone-full' });
    await settle();
    expect(app.engine.getState().posts[0]?.stage).toEqual({ kind: 'failed', reason: 'phone-full' });
  });

  it('gives up on a connection that keeps dropping only while the app is there with a signal', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    app.setPhone({ front: false });
    uploader.change(id, { failedTries: 9 });
    await settle();
    expect(app.engine.getState().posts[0]?.stage.kind).not.toBe('failed');
    app.setPhone({ front: true });
    await settle();
    uploader.change(id, { failedTries: 9 });
    await settle();
    expect(app.engine.getState().posts[0]?.stage).toEqual({ kind: 'failed', reason: 'kept-dropping' });
  });

  it('is taken back: the native side cancels it, and nothing is left there', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 1);
    app.engine.discard(id);
    await wait(1_000);
    expect(uploader.cancelled).toEqual([id]);
    expect(uploader.ledgers.size).toBe(0);
    expect(server.removed).toEqual([id]);
  });
});

describe('mobile data', () => {
  it('uses the network the climber agreed to', () => {
    expect(networkFor({ mobileData: 'wait' }, MB)).toBe('unmetered');
    expect(networkFor({ mobileData: 'allowed' }, 200 * MB)).toBe('any');
    expect(networkFor({ mobileData: 'unasked' }, 30 * MB)).toBe('any');
    expect(networkFor({ mobileData: 'unasked' }, 200 * MB)).toBe('unmetered');
  });

  it('asks before a large one, and hands it over with the answer', async () => {
    const { app, uploader } = phoneWith({ phone: { metered: true } });
    const id = await postOne(app, 200 * MB);
    expect(uploader.handovers).toHaveLength(0);
    app.engine.chooseData(id, 'allowed');
    await settle();
    expect(uploader.handovers.at(-1)?.network).toBe('any');
  });

  it('starts over under another choice, and leaves nothing on mobile data', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    expect(uploader.handovers.at(-1)?.network).toBe('any');
    app.engine.chooseData(id, 'wait');
    await settle();
    expect(uploader.handovers.at(-1)?.network).toBe('unmetered');
    app.setPhone({ metered: true });
    await settle();
    expect(uploader.ledgers.get(id)?.network).toBe('unmetered');
  });
});

describe('another account', () => {
  it('neither sees nor finishes it', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    app.signIn(null);
    uploader.clear(null);
    app.signIn('kim');
    await settle();
    expect(app.engine.getState().posts).toEqual([]);
    expect(uploader.ledgers.size).toBe(0);
    uploader.send(id);
    expect(server.rows.get(id)?.parts.size).toBe(0);
    expect(server.rows.get(id)?.owner).toBe('alex');
  });

  it("is told nothing about a ledger that isn't theirs", async () => {
    const { app, uploader } = phoneWith();
    await postOne(app);
    const [post] = app.engine.getState().posts;
    expect(post && uploader.native.read(post)).not.toBeNull();
    expect(post && uploader.native.read({ ...post, owner: 'kim' })).toBeNull();
  });
});

describe('the flag changed between two starts', () => {
  it('a video goes on the way it began: natively', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 2);
    uploader.phone.isOn = false;
    const again = restart(app);
    await settle();
    expect(lastHandover(uploader)).toEqual([3, 4]);
    expect(again.sending.size).toBe(0);
    uploader.send(id);
    await goLive(again, id);
    const next = await postOne(again);
    expect(uploader.handovers.some((handover) => handover.id === next)).toBe(false);
    expect(again.sending.size).toBeGreaterThan(0);
  });

  it('and from JavaScript', async () => {
    const { app, uploader } = phoneWith();
    uploader.phone.isOn = false;
    await postOne(app);
    expect(app.sending.size).toBeGreaterThan(0);
    uploader.phone.isOn = true;
    const again = restart(app);
    await wait(60_000 + 10 * PART_MS);
    expect(uploader.handovers).toHaveLength(0);
    expect([...again.server.rows.values()][0]?.parts.size).toBe(4);
  });

  it('on a build without the native side JavaScript finishes it', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app);
    uploader.send(id, 2);
    uploader.phone.isThere = false;
    const again = restart(app);
    await wait(60_000 + 10 * PART_MS);
    expect(again.server.rows.get(id)?.parts.size).toBe(4);
  });
});
