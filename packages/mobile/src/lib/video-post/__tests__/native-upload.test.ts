import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { networkFor } from '../native-upload';
import { allGoOnAlone } from '../post-queue';
import { postingNow } from '../posting-now';
import {
  connectionLost,
  fakeServer,
  MB,
  PART,
  PART_MS,
  restart,
  settle,
  signedIn,
  wait,
  type FakeApp,
} from './fake-phone';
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
const goesOn = ({ engine }: FakeApp) => allGoOnAlone(engine.getState().posts, engine.getState());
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
    expect(app.engine.getState().withNative).toEqual(new Map([[id, { goesOnAlone: true, waitsFor: null }]]));
    expect(app.view(id)?.status).toMatchObject({ kind: 'uploading', safeToLeave: true });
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
    expect(app.view(id)?.status).toMatchObject({ kind: 'uploading', safeToLeave: false });
    expect(goesOn(app)).toBe(false);
    // The job began.
    uploader.phone.goesOnAlone = true;
    uploader.change(id, {});
    expect(app.view(id)?.status).toMatchObject({ safeToLeave: true });
    expect(goesOn(app)).toBe(true);
  });
});

it('is known by its attempt from the first moment until that is linked, also after a restart', async () => {
  const { app } = phoneWith();
  const attempt = { id: 'saved', isSendSeen: true as const };
  const posting = app.engine.post({ ...app.pick(30 * MB), attempt });
  // Its copy isn't made yet.
  expect(app.engine.getState().posts).toMatchObject([{ stage: { kind: 'copying' }, attempt }]);
  const id = await posting;
  await settle();
  const again = restart(app);
  await settle();
  expect(again.engine.getState().posts).toMatchObject([{ id, attempt }]);
  again.engine.linked(id);
  expect(again.engine.getState().posts[0].attempt).toBeUndefined();
});

describe('several videos', () => {
  it('are all handed over at once, and finish with the app closed', async () => {
    const { app, uploader, server } = phoneWith();
    const ids = [await postOne(app), await postOne(app), await postOne(app)];
    expect(uploader.handovers.map(({ id }) => id)).toEqual(ids);
    expect(ids.map(app.status)).toEqual(['uploading', 'uploading', 'uploading']);
    expect(goesOn(app)).toBe(true);
    app.close();
    ids.forEach((id) => {
      uploader.send(id);
      server.finish(id, { state: 'READY', failure: null });
    });
    const again = restart(app);
    await wait(60_000);
    expect(ids.map(again.status)).toEqual(['live', 'live', 'live']);
    expect(uploader.handovers).toHaveLength(3);
    expect(uploader.ledgers.size).toBe(0);
  });

  it('keep their own progress, and one that stops leaves the others alone', async () => {
    const { app, uploader } = phoneWith();
    const [one, other] = [await postOne(app), await postOne(app)];
    uploader.send(other, 2);
    expect([app.percent(one), app.percent(other)]).toEqual([0, 53]);
    uploader.change(one, { trouble: 'file-gone' });
    app.engine.discard(one);
    await settle();
    expect(uploader.cancelled).toEqual([one]);
    expect(uploader.ledgers.has(other)).toBe(true);
    uploader.send(other);
    await goLive(app, other);
    expect(app.status(other)).toBe('live');
  });

  it('one that broke off is handed over again while the others go on', async () => {
    const { app, uploader } = phoneWith();
    const [one, other] = [await postOne(app), await postOne(app)];
    uploader.change(one, { trouble: 'refused' });
    await wait(1_000);
    expect(uploader.handovers.map(({ id }) => id)).toEqual([one, other, one]);
    expect(app.status(other)).toBe('uploading');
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

  it('hands over a large one for Wi-Fi only, and asks meanwhile', async () => {
    const { app, uploader } = phoneWith({ phone: { metered: true } });
    const id = await postOne(app, 200 * MB);
    expect(uploader.handovers.map(({ network }) => network)).toEqual(['unmetered']);
    expect(app.status(id)).toBe('mobile-data-question');
    expect(goesOn(app)).toBe(true);
    app.engine.chooseData(id, 'allowed');
    await settle();
    expect(uploader.handovers.map(({ network }) => network)).toEqual(['unmetered', 'any']);
    expect(app.status(id)).toBe('uploading');
  });

  it('hands over one that waits for Wi-Fi, which then goes up with the app closed', async () => {
    const { app, uploader, server } = phoneWith({ phone: { metered: true } });
    const id = await app.engine.post(app.pick(30 * MB, { waitForWifi: true }));
    await settle();
    expect(uploader.handovers.map(({ network }) => network)).toEqual(['unmetered']);
    expect(app.status(id)).toBe('waiting-for-wifi');
    app.close();
    uploader.send(id);
    server.finish(id, { state: 'READY', failure: null });
    const again = restart(app);
    await wait(10_000);
    expect(again.status(id)).toBe('live');
  });

  it('stays on Wi-Fi when they go out of reach without an answer', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app, 200 * MB);
    app.setPhone({ metered: true });
    app.setPhone({ front: false });
    await wait(60_000);
    expect(uploader.handovers).toHaveLength(1);
    expect(uploader.ledgers.get(id)?.network).toBe('unmetered');
  });

  it('takes mobile data without a question once little is left, as it does for a small one', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app, 60 * MB);
    uploader.send(id, 3);
    expect(uploader.handovers).toHaveLength(1);
    app.setPhone({ metered: true });
    await settle();
    expect(uploader.handovers.map(({ network }) => network)).toEqual(['unmetered', 'any']);
    expect(app.status(id)).toBe('uploading');
  });

  it('says what only the phone knows: on a hotspot nothing goes up, and one can be behind another', async () => {
    const { app, uploader } = phoneWith();
    const id = await postOne(app, 200 * MB);
    const now = () => postingNow(app.views.all(), 0);
    expect(app.status(id)).toBe('uploading');
    uploader.change(id, { waitsFor: 'wifi' });
    expect(app.status(id)).toBe('waiting-for-wifi');
    expect(now()).toMatchObject({ line: 'wifi', waiting: 1 });
    expect(goesOn(app)).toBe(true);
    uploader.change(id, { waitsFor: 'room' });
    expect(app.status(id)).toBe('queued');
    uploader.change(id, { waitsFor: null });
    expect(app.status(id)).toBe('uploading');
    expect(now()).toMatchObject({ line: 'posting', waiting: 0 });
  });

  it('stops at once after "Wait for Wi-Fi", also when the server does not answer', async () => {
    const { app, uploader, server } = phoneWith({ phone: { metered: true } });
    const id = await postOne(app);
    expect(uploader.ledgers.get(id)?.network).toBe('any');
    server.trouble.push(connectionLost());
    app.engine.chooseData(id, 'wait');
    expect(uploader.ledgers.size).toBe(0);
    await wait(2_000);
    expect(uploader.ledgers.get(id)?.network).toBe('unmetered');
    expect(app.status(id)).toBe('waiting-for-wifi');
  });

  it('stops an older choice that was still running at the start of the app', async () => {
    const { app, uploader, server } = phoneWith();
    const id = await postOne(app);
    app.engine.chooseData(id, 'wait');
    await settle();
    const ledger = uploader.ledgers.get(id);
    Object.assign(ledger ?? {}, { network: 'any' });
    server.trouble.push(connectionLost());
    restart(app);
    await settle();
    expect(uploader.ledgers.size).toBe(0);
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
    await wait(2 * PART_MS);
    // Not one question over the bridge: nothing on this phone went the other way.
    expect(uploader.sweeps.count).toBe(0);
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
    expect(again.engine.getState().posts[0]?.isSentNatively).toBe(false);
    await wait(60_000 + 10 * PART_MS);
    expect(again.server.rows.get(id)?.parts.size).toBe(4);
  });
});
