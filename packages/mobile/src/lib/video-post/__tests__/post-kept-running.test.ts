// The app kept running by the system in the background (iOS 26): the queue goes on as if the app were open, except
// for the question about mobile data, which waits for somebody to look at the screen.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { holdForNextPart, holdOn, mustStop, nextUp, statusOf, type PostSituation } from '../post-queue';
import type { PhoneState, VideoPost } from '../video-post';
import { CLIMB, connectionLost, MB, PART_MS, settle, signedIn, wait } from './fake-phone';

const post = (change: Partial<VideoPost> = {}): VideoPost => ({
  version: 1,
  id: 'a',
  owner: 'alex',
  climb: CLIMB,
  boardUuid: null,
  wallSizeId: null,
  logUuid: null,
  isBoundToLog: false,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: 'a.mp4',
  bytes: 80 * MB,
  isCut: false,
  stage: { kind: 'uploading' },
  percent: 40,
  landed: 32 * MB,
  asked: true,
  handedOver: false,
  isSentNatively: false,
  startedOver: false,
  earlierIds: [],
  mobileData: 'unasked',
  ...change,
});
const AWAY: PhoneState = { online: true, metered: false, front: false, keptRunning: false };
const KEPT: PhoneState = { ...AWAY, keptRunning: true };

describe('the rules with the app kept running', () => {
  it('counts an app that is kept running as there', () => {
    // Android, or an iPhone told to wait for Wi-Fi: the app sends those itself.
    expect(holdOn(post(), AWAY, false)).toBe('away');
    expect(holdOn(post(), KEPT, false)).toBeNull();
    expect(holdOn(post({ mobileData: 'wait' }), KEPT, true)).toBeNull();
    expect(mustStop(post(), KEPT, false)).toBe(false);
    expect(mustStop(post(), AWAY, false)).toBe(true);
    expect(nextUp([post()], KEPT, false)?.id).toBe('a');
    expect(nextUp([post()], AWAY, false)).toBeNull();
  });

  it('still waits for Wi-Fi, and leaves the question about mobile data for the screen', () => {
    const large = post({ landed: 0 });
    expect(holdOn(post({ mobileData: 'wait' }), { ...KEPT, metered: true }, true)).toBe('wifi');
    expect(holdOn(large, { ...KEPT, metered: true }, true)).toBe('mobile-data-question');
    // Nobody is looking, so parts that iOS has are left to it, as with the app away. No new part goes to it, though:
    // the upload stops handing them over (below).
    expect(mustStop(large, { ...KEPT, metered: true }, true)).toBe(false);
    expect(mustStop(large, { ...KEPT, metered: true, front: true }, true)).toBe(true);
    // The next one may go past it meanwhile.
    expect(nextUp([large, post({ id: 'b', bytes: 8 * MB, landed: 0 })], { ...KEPT, metered: true }, true)?.id).toBe(
      'b',
    );
  });

  it('holds the next part back with no network when mobile data would hold it', () => {
    const offline = { ...KEPT, online: false };
    expect(holdOn(post({ landed: 0 }), offline, true)).toBe('signal');
    expect(holdForNextPart(post({ landed: 0 }), offline, true)).toBe('mobile-data-question');
    expect(holdForNextPart(post({ mobileData: 'wait' }), offline, true)).toBe('wifi');
    // Small enough, or already agreed to: iOS may have it, and sends it once the signal is back.
    expect(holdForNextPart(post(), offline, true)).toBe('signal');
    expect(holdForNextPart(post({ landed: 0, mobileData: 'allowed' }), offline, true)).toBe('signal');
    expect(holdForNextPart(post({ landed: 0 }), KEPT, true)).toBeNull();
  });

  it('says that leaving the app is safe while it is kept running', () => {
    const situation = (phone: PhoneState): PostSituation => ({
      phone,
      systemCarriesOn: false,
      sending: { id: 'a', allHandedOver: false },
      withNative: new Map(),
      waitingToRetry: new Set(),
      pausedWhileAway: new Set(),
    });
    const uploading = (phone: PhoneState) => statusOf(post(), [post()], situation(phone));
    expect(uploading({ ...AWAY, front: true })).toMatchObject({ kind: 'uploading', safeToLeave: false });
    expect(uploading({ ...KEPT, front: true })).toMatchObject({ kind: 'uploading', safeToLeave: true });
    expect(uploading(AWAY)).toEqual({ kind: 'paused' });
  });
});

describe('the queue with the app kept running', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('carries on in the background while it is kept running, and stops when that ends', async () => {
    const app = signedIn({ systemCarriesOn: false, phone: { keptRunning: true } });
    const id = await app.engine.post(app.pick(40 * MB));
    await wait(PART_MS * 1.5);
    app.setPhone({ front: false });
    expect(app.sending.size).toBe(2);
    expect(app.view(id)?.status).toMatchObject({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false });
    await wait(PART_MS);
    const percent = app.percent(id) ?? 0;
    expect(percent).toBeGreaterThan(40);

    // The climber stopped it in the card, or the system did.
    app.setPhone({ keptRunning: false });
    expect(app.sending.size).toBe(0);
    expect(app.status(id)).toBe('paused');
    await wait(60_000);
    expect(app.percent(id)).toBe(percent);
    app.setPhone({ front: true });
    await settle();
    expect(app.view(id)?.status).toMatchObject({ kind: 'uploading', pausedWhileAway: true });
  });

  it('sees a video go live with the phone locked only while it is kept running', async () => {
    const locked = signedIn();
    const first = await locked.engine.post(locked.pick(8 * MB));
    locked.setPhone({ front: false });
    await wait(PART_MS);
    locked.server.finish(first, { state: 'READY', failure: null });
    await wait(60_000);
    expect(locked.status(first)).toBe('almost-live');

    const kept = signedIn({ phone: { keptRunning: true } });
    const second = await kept.engine.post(kept.pick(8 * MB));
    kept.setPhone({ front: false });
    await wait(PART_MS);
    kept.server.finish(second, { state: 'READY', failure: null });
    await wait(4_000);
    expect(kept.status(second)).toBe('live');
  });

  it('hands iOS no new part on mobile data nobody agreed to, and asks once somebody looks', async () => {
    const app = signedIn({ phone: { keptRunning: true } });
    // Writing each part's file takes a while, so the Wi-Fi can go halfway through the video.
    app.cut = () => new Promise((resolve) => setTimeout(resolve, 100));
    const id = await app.engine.post(app.pick(160 * MB));
    await wait(250);
    app.setPhone({ front: false });
    app.setPhone({ metered: true });
    const handedOver = app.sending.size;
    expect(handedOver).toBeGreaterThan(0);
    expect(handedOver).toBeLessThan(20);
    await wait(60_000);
    // The parts iOS had landed, and no other part went out.
    expect(app.server.rows.get(id)?.parts.size).toBe(handedOver);
    expect(app.mostAtOnce).toBe(handedOver);
    app.setPhone({ front: true });
    await settle();
    expect(app.status(id)).toBe('mobile-data-question');
    app.engine.chooseData(id, 'allowed');
    await wait(PART_MS * 5);
    expect(app.status(id)).toBe('almost-live');
  });

  // Between Wi-Fi and mobile data the phone can be offline for a moment, or online over a network it hasn't named.
  // Either way it says `metered` for "none" and "unknown" (`isMetered`), and maybe not at all while only the
  // connection check has noticed.
  it.each([
    { gap: 'no network', offline: { online: false, metered: true } },
    { gap: 'a lost connection on Wi-Fi', offline: { online: false, metered: false } },
  ])('hands iOS no new part during $gap on the way to mobile data', async ({ offline }) => {
    const app = signedIn({ phone: { keptRunning: true } });
    app.cut = () => new Promise((resolve) => setTimeout(resolve, 100));
    const id = await app.engine.post(app.pick(160 * MB));
    await wait(250);
    app.setPhone({ front: false });
    app.setPhone(offline);
    const handedOver = app.sending.size;
    expect(handedOver).toBeGreaterThan(0);
    await wait(500);
    expect(app.sending.size).toBe(handedOver);
    app.setPhone({ online: true, metered: true });
    await wait(60_000);
    expect(app.server.rows.get(id)?.parts.size).toBe(handedOver);
    expect(app.mostAtOnce).toBe(handedOver);
    app.setPhone({ front: true });
    await settle();
    expect(app.status(id)).toBe('mobile-data-question');
  });

  it('keeps handing iOS parts during a lost signal when mobile data is fine for the video', async () => {
    const app = signedIn({ phone: { keptRunning: true } });
    app.cut = () => new Promise((resolve) => setTimeout(resolve, 100));
    const id = await app.engine.post(app.pick(40 * MB));
    await wait(150);
    app.setPhone({ front: false });
    app.setPhone({ online: false, metered: true });
    const before = app.sending.size;
    await wait(300);
    expect(app.sending.size).toBeGreaterThan(before);
    app.setPhone({ online: true });
    await wait(PART_MS * 5);
    expect(app.status(id)).toBe('almost-live');
  });

  it('backs off and gives up on a connection that keeps dropping, instead of trying every second', async () => {
    const app = signedIn({ systemCarriesOn: false, phone: { front: false, keptRunning: true } });
    const id = await app.engine.post(app.pick(8 * MB));
    app.partTrouble.push(...Array.from({ length: 20 }, () => connectionLost()));
    await wait(200_000);
    expect(app.view(id)?.status).toEqual({ kind: 'failed', reason: 'kept-dropping', canTryAgain: true });
  });
});
