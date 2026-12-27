import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIMB, connectionLost, fakeDisk, MB, PART_MS, Refused, settle, signedIn, startApp, wait } from './fake-phone';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('posting a video', () => {
  it('checks the archive owner before keeping even a cut copy', async () => {
    const app = signedIn();
    await expect(app.engine.post({ ...app.pick(), expectedOwner: 'previous-climber' })).rejects.toMatchObject({
      name: 'PostNotQueued',
      reason: 'signed-out',
    });
    expect(app.disk.kept.size).toBe(0);
  });

  it('goes from picked to live', async () => {
    const app = signedIn();
    const video = app.pick();
    const id = await app.engine.post(video);
    // The app has its own copy now, and the picked file is still there for Instagram.
    expect([...app.disk.kept]).toEqual([[`alex/${id}.mp4`, 30 * MB]]);
    expect(app.disk.picked.has(video.uri)).toBe(true);

    await settle();
    expect(app.view(id)?.status).toEqual({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false });
    await wait(PART_MS / 2);
    expect(app.percent(id)).toBe(50);
    await wait(PART_MS / 2);
    expect(app.status(id)).toBe('almost-live');
    expect(app.disk.parts.size).toBe(0);

    app.server.finish(id, { state: 'READY', failure: null });
    await wait(4_000);
    expect(app.view(id)).toMatchObject({ status: { kind: 'live' }, percent: 100 });
  });

  it('keeps a live video for ten minutes, then clears up after itself', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(id, { state: 'READY', failure: null });
    await wait(4_000);
    await wait(599_000);
    expect(app.status(id)).toBe('live');
    expect(app.disk.kept.size).toBe(1);
    await wait(2_000);
    expect(app.view(id)).toBeNull();
    expect(app.disk.kept.size).toBe(0);
    expect(app.watchers.size).toBe(0);
  });

  it('never saves the links', async () => {
    const app = signedIn();
    await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    expect(app.disk.records.get('alex')).toContain('"asked":true');
    expect(app.disk.records.get('alex')).not.toContain('https:');
  });

  it.each([
    ['nobody is signed in', 'signed-out'],
    ['the picked file is gone', 'file-gone'],
    ['it is over 250 MB', 'too-large'],
    ['the phone is full', 'phone-full'],
  ])('keeps nothing when %s', async (_, reason) => {
    const app = startApp();
    const video = app.pick(reason === 'too-large' ? 250 * MB + 1 : 30 * MB);
    if (reason !== 'signed-out') {
      app.signIn('alex');
    }
    if (reason === 'file-gone') {
      app.disk.picked.clear();
    }
    if (reason === 'phone-full') {
      app.copy = () => Promise.reject(new Error('no space'));
    }
    await expect(app.engine.post(video)).rejects.toMatchObject({ name: 'PostNotQueued', reason });
    expect(app.engine.getState().posts).toEqual([]);
    expect(app.disk.kept.size).toBe(0);
    expect(app.server.asked).toEqual([]);
  });

  it('asks less and less often, and at once when the app is back', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    const find = vi.spyOn(app.server, 'find');
    await wait(60_000);
    const asked = find.mock.calls.length;
    expect(asked).toBeGreaterThan(3);
    expect(asked).toBeLessThan(8);
    app.setPhone({ front: false });
    await wait(600_000);
    expect(find).toHaveBeenCalledTimes(asked);
    app.server.finish(id, { state: 'READY', failure: null });
    app.setPhone({ front: true });
    await settle();
    expect(app.status(id)).toBe('live');
  });

  it.each([
    ['says so', true],
    ['has forgotten it', false],
  ])('says a video was taken off the climb once the server %s, not after one slow answer', async (_, remembers) => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.rows.delete(id);
    if (remembers) {
      app.server.removed.push(id);
    }
    await wait(4_000);
    expect(app.status(id)).toBe('almost-live');
    await wait(60_000);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'removed', canTryAgain: false });
    // Not sent a second time.
    expect(app.server.asked).toEqual([id, id]);
  });

  it('keeps a video that the climb does not list for a while', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    const find = vi.spyOn(app.server, 'find').mockResolvedValue(null);
    await wait(600_000);
    expect(app.status(id)).toBe('almost-live');
    expect(app.disk.kept.size).toBe(1);
    find.mockRestore();
    app.server.finish(id, { state: 'READY', failure: null });
    await wait(300_000);
    expect(app.status(id)).toBe('live');
  });
});

describe('a second video', () => {
  it('goes up when the first could not be copied', async () => {
    const app = signedIn();
    let give: (error: Error) => void = () => {};
    app.copy = () => new Promise((_resolve, reject) => (give = reject));
    const first = app.engine.post(app.pick()).catch((error: unknown) => error);
    app.copy = async () => {};
    const second = await app.engine.post(app.pick());
    await wait(60_000);
    expect(app.status(second)).toBe('queued');
    give(new Error('No space left: /var/mobile/video-posts/alex/video.mp4'));
    expect(await first).toMatchObject({ reason: 'phone-full' });
    await wait(PART_MS);
    expect(app.status(second)).toBe('almost-live');
    // The phone's own error names the account's folder.
    expect(app.reported.map(String)).toEqual(['PostNotQueued: Video not queued: phone-full']);
  });

  it('waits for the first', async () => {
    const app = signedIn();
    const first = await app.engine.post(app.pick());
    const second = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    expect(app.status(first)).toBe('uploading');
    expect(app.status(second)).toBe('queued');
    expect([...app.sending.keys()].every((key) => key.startsWith(first))).toBe(true);
    await wait(PART_MS / 2);
    expect(app.status(first)).toBe('almost-live');
    expect(app.status(second)).toBe('uploading');
    await wait(PART_MS);
    expect(app.status(second)).toBe('almost-live');
    expect(app.server.asked).toEqual([first, second]);
  });

  it('goes first when the first waits for an answer, and does not wait for a failed one', async () => {
    const app = signedIn({ phone: { metered: true } });
    const large = await app.engine.post(app.pick(80 * MB));
    const small = await app.engine.post(app.pick(10 * MB));
    await wait(PART_MS);
    expect(app.status(large)).toBe('mobile-data-question');
    expect(app.status(small)).toBe('almost-live');

    app.server.trouble = [new Refused({ kind: 'refused', reason: 'limit' })];
    const refused = await app.engine.post(app.pick(10 * MB));
    const next = await app.engine.post(app.pick(10 * MB));
    await wait(PART_MS);
    expect(app.view(refused)?.status).toEqual({ kind: 'failed', reason: 'limit', canTryAgain: true });
    expect(app.status(next)).toBe('almost-live');
  });
});

describe('no signal', () => {
  it('waits, and carries on by itself', async () => {
    const app = signedIn({ phone: { online: false } });
    const id = await app.engine.post(app.pick());
    await wait(3_600_000);
    expect(app.status(id)).toBe('waiting-for-signal');
    expect(app.server.asked).toEqual([]);
    app.setPhone({ online: true });
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });

  it('starts nothing before the phone has said which network it is on', async () => {
    const app = signedIn({ silent: true });
    await app.engine.post(app.pick());
    await wait(60_000);
    expect(app.server.asked).toEqual([]);
    app.setPhone({});
    await settle();
    expect(app.server.asked).toHaveLength(1);
  });

  it('does not count towards giving up', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const id = await app.engine.post(app.pick());
    for (let time = 0; time < 12; time += 1) {
      app.setPhone({ online: true });
      await wait(PART_MS / 4);
      app.setPhone({ online: false });
      await wait(60_000);
    }
    expect(app.status(id)).toBe('waiting-for-signal');
  });
});

describe('leaving the app', () => {
  it('has handed every part to an iPhone by then, and they land without the app', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick(64 * MB));
    await settle();
    expect(app.sending.size).toBe(8);
    expect([...app.sending.values()].every(({ alone }) => alone)).toBe(true);
    app.setPhone({ front: false });
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });

  it('pauses on Android and says so when it carries on', async () => {
    const app = signedIn({ systemCarriesOn: false });
    const id = await app.engine.post(app.pick(40 * MB));
    await wait(PART_MS * 1.5);
    expect(app.mostAtOnce).toBe(2);
    expect(app.view(id)?.status).toMatchObject({ safeToLeave: false, pausedWhileAway: false });
    app.setPhone({ front: false });
    expect(app.sending.size).toBe(0);
    expect(app.status(id)).toBe('paused');
    await wait(600_000);
    const percent = app.percent(id);
    app.setPhone({ front: true });
    await settle();
    expect(app.view(id)?.status).toMatchObject({ kind: 'uploading', pausedWhileAway: true });
    expect(app.percent(id)).toBe(percent);
    await wait(PART_MS * 2);
    expect(app.status(id)).toBe('almost-live');
  });
});

describe('mobile data', () => {
  it('asks before a large video, and sends a small one', async () => {
    const app = signedIn({ phone: { metered: true } });
    const small = await app.engine.post(app.pick(50 * MB));
    await wait(PART_MS);
    expect(app.status(small)).toBe('almost-live');
    const large = await app.engine.post(app.pick(51 * MB));
    await wait(60_000);
    expect(app.status(large)).toBe('mobile-data-question');
    expect(app.server.asked).toEqual([small]);
    app.engine.chooseData(large, 'allowed');
    await wait(PART_MS);
    expect(app.status(large)).toBe('almost-live');
  });

  it('waits for Wi-Fi when told to, and never lets the system finish it over mobile data', async () => {
    const app = signedIn({ phone: { metered: true } });
    const id = await app.engine.post(app.pick(80 * MB));
    await settle();
    app.engine.chooseData(id, 'wait');
    await wait(60_000);
    expect(app.status(id)).toBe('waiting-for-wifi');
    app.setPhone({ metered: false });
    await wait(PART_MS / 2);
    expect(app.sending.size).toBe(2);
    expect([...app.sending.values()].some(({ alone }) => alone)).toBe(false);
    app.setPhone({ metered: true });
    expect(app.sending.size).toBe(0);
    expect(app.status(id)).toBe('waiting-for-wifi');
  });

  it('asks when the Wi-Fi drops halfway, but only once there is somebody to ask', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick(160 * MB));
    await settle();
    app.setPhone({ front: false });
    app.setPhone({ metered: true });
    expect(app.sending.size).toBe(20);
    app.setPhone({ front: true });
    expect(app.sending.size).toBe(0);
    expect(app.status(id)).toBe('mobile-data-question');
  });

  it('takes parts back from the system when the answer changes to Wi-Fi only', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick(80 * MB));
    await settle();
    expect(app.sending.size).toBe(10);
    app.engine.chooseData(id, 'wait');
    await settle();
    expect(app.sending.size).toBe(2);
    expect([...app.sending.values()].some(({ alone }) => alone)).toBe(false);
  });
});

describe('mobile data nobody agreed to', () => {
  it('counts what is only in the air as not sent', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick(80 * MB));
    await wait(PART_MS / 2);
    expect(app.percent(id)).toBe(50);
    // The half that is in the air is lost with the Wi-Fi, so all 80 MB are left.
    app.setPhone({ metered: true });
    expect(app.sending.size).toBe(0);
    expect(app.status(id)).toBe('mobile-data-question');
  });

  it('sends nothing when the Wi-Fi went while the server was still answering', async () => {
    const app = signedIn();
    let answer = () => {};
    const server = { ...app.server };
    vi.spyOn(app.server, 'post').mockImplementationOnce(async (video) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return server.post(video);
    });
    const id = await app.engine.post(app.pick(80 * MB));
    await settle();
    app.setPhone({ front: false });
    app.setPhone({ metered: true });
    answer();
    await wait(60_000);
    expect(app.mostAtOnce).toBe(0);
    app.setPhone({ front: true });
    expect(app.status(id)).toBe('mobile-data-question');
    app.setPhone({ metered: false });
    await wait(PART_MS);
    expect(app.status(id)).toBe('almost-live');
  });
});

describe('taking a video back', () => {
  it('stops it here and on the server, and clears its files', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    app.engine.discard(id);
    expect(app.view(id)).toBeNull();
    expect(app.sending.size).toBe(0);
    expect(app.disk.kept.size + app.disk.parts.size).toBe(0);
    await settle();
    expect(app.server.removed).toEqual([id]);
    expect(app.engine.getState().posts).toEqual([]);
  });

  it('deletes after the request that is still on its way, never before', async () => {
    const app = signedIn();
    let answer = () => {};
    const server = { ...app.server };
    vi.spyOn(app.server, 'post').mockImplementationOnce(async (video) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return server.post(video);
    });
    const id = await app.engine.post(app.pick());
    await settle();
    app.engine.discard(id);
    await wait(10_000);
    expect(app.server.removed).toEqual([]);
    answer();
    await settle();
    expect(app.server.removed).toEqual([id]);
    expect(app.server.rows.size).toBe(0);
  });

  it.each([
    ['at once', 0, 0],
    ['when the first delete does not get through', 1, 10_000],
  ])('sends another video of the climb only after the delete, %s', async (_, troubles, ms) => {
    const app = signedIn();
    const order = vi.spyOn(app.server, 'post');
    const first = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    app.setPhone({ online: false });
    app.engine.discard(first);
    const second = await app.engine.post(app.pick());
    const other = { ...app.pick(), climb: { ...CLIMB, uuid: 'climb-2' } };
    order.mockImplementation(async (video) => {
      // One video per climb: this is where the server says no.
      expect(video.climb.uuid === CLIMB.uuid && app.server.rows.has(first)).toBe(false);
      return { state: 'PROCESSING', failure: null, partSize: 1, urls: [], uploadedParts: [] };
    });
    app.server.removeTrouble = Array.from({ length: troubles }, connectionLost);
    // A video of another climb has nothing to wait for, so it goes first.
    const third = await app.engine.post(other);
    app.setPhone({ online: true });
    await wait(ms + PART_MS);
    expect(app.server.removed).toEqual([first]);
    expect(order.mock.calls.map(([video]) => video.id).slice(1)).toEqual([third, second]);
    expect(app.status(second)).toBe('almost-live');
  });

  it('keeps telling the server until it has heard, also after a restart', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    app.server.removeTrouble = [connectionLost()];
    app.engine.discard(id);
    await settle();
    expect(app.server.removed).toEqual([]);
    app.close();
    const again = signedIn({ disk: app.disk, server: app.server });
    expect(again.view(id)).toBeNull();
    await settle();
    expect(app.server.removed).toEqual([id]);
    expect(app.disk.records.get('alex')).toBe('[]');
  });

  it('is not done when the server refuses', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS / 2);
    app.server.removeTrouble = [
      new Refused({ kind: 'refused', reason: 'unavailable' }),
      new Refused({ kind: 'refused', reason: 'unavailable' }),
    ];
    app.engine.discard(id);
    await settle();
    expect(app.engine.getState().posts).toHaveLength(1);
    expect(app.view(id)).toBeNull();
    await wait(60_000);
    expect(app.server.removed).toEqual([id]);
    expect(app.engine.getState().posts).toEqual([]);
  });

  it('still tells the server when it comes in the middle of the third look for a missing video', async () => {
    const app = signedIn();
    const id = await app.engine.post(app.pick());
    await wait(PART_MS);
    let answer = () => {};
    const find = vi.spyOn(app.server, 'find').mockResolvedValue(null);
    await wait(4_000 + 6_000);
    find.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (answer = resolve));
      return null;
    });
    await wait(9_000);
    expect(find).toHaveBeenCalledTimes(3);
    app.engine.discard(id);
    answer();
    await settle();
    expect(app.server.removed).toEqual([id]);
  });

  it('says nothing to a server that never heard of it, and leaves a live one up', async () => {
    const app = signedIn({ phone: { online: false } });
    const waiting = await app.engine.post(app.pick());
    app.engine.discard(waiting);
    app.setPhone({ online: true });
    const live = await app.engine.post(app.pick());
    await wait(PART_MS);
    app.server.finish(live, { state: 'READY', failure: null });
    await wait(4_000);
    app.engine.discard(live);
    await wait(60_000);
    expect(app.server.removed).toEqual([]);
    expect(app.server.rows.has(live)).toBe(true);
    expect(app.disk.kept.size).toBe(0);
  });

  it('leaves no copy behind when it is taken back during the copy', async () => {
    const app = signedIn({ disk: fakeDisk() });
    let copied = () => {};
    app.copy = () => new Promise((resolve) => (copied = resolve));
    const posting = app.engine.post(app.pick());
    const [{ id }] = app.engine.getState().posts;
    app.engine.discard(id);
    copied();
    await posting;
    expect(app.disk.kept.size).toBe(0);
    expect(app.server.asked).toEqual([]);
  });
});
