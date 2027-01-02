import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PART_MS, settle, signedIn, wait } from '../../video-post/__tests__/fake-phone';
import { createGoneVideos } from '../gone-videos';
import { keepListsInStep } from '../keep-lists-in-step';
import {
  climbVideoCountsKey,
  climbVideosKey,
  refreshVideoLists,
  userVideosKey,
  logExtrasKey,
  sessionPageKey,
  videoFeedKey,
} from '../video-lists';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The real queue against a phone and a server that aren't there. */
function start() {
  const app = signedIn();
  const gone = createGoneVideos();
  const refresh = vi.fn();
  const stop = keepListsInStep(app.engine, gone, refresh);
  return { app, gone, refresh, stop };
}

describe('the lists on a climb and a profile', () => {
  it('are asked again when a video goes live, and not for every part of it', async () => {
    const { app, refresh } = start();
    const id = await app.engine.post(app.pick());
    await wait(6 * PART_MS);
    expect(app.status(id)).toBe('almost-live');
    expect(refresh).not.toHaveBeenCalled();
    app.server.finish(id, { state: 'READY', failure: null });
    await wait(30_000);
    expect(app.status(id)).toBe('live');
    expect(refresh).toHaveBeenCalledTimes(1);
    // Forgotten after a while. The lists have it by then.
    await wait(60 * 60_000);
    expect(app.status(id)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('lose a video at once when it is taken back, and hear when the server has let go of it', async () => {
    const { app, gone, refresh } = start();
    const id = await app.engine.post(app.pick());
    await wait(500);
    app.setPhone({ online: false });
    await settle();
    app.engine.discard(id);
    await settle();
    expect(gone.get().has(id)).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
    app.setPhone({ online: true });
    await wait(30_000);
    expect(app.server.removed).toEqual([id]);
    expect(refresh).toHaveBeenCalledTimes(1);
    // The list that comes back now can still be from before.
    expect(gone.get().has(id)).toBe(true);
  });

  it('are left alone once nobody listens', async () => {
    const { app, gone, stop } = start();
    const id = await app.engine.post(app.pick());
    stop();
    app.engine.discard(id);
    await settle();
    expect(gone.get().size).toBe(0);
  });

  it("are refreshed whoever's they are, on climbs and on profiles", () => {
    const invalidateQueries = vi.fn(async () => {});
    refreshVideoLists({ invalidateQueries });
    const prefixes = invalidateQueries.mock.calls.map((call: unknown[]) => call[0]);
    expect(prefixes).toEqual([
      { queryKey: [climbVideosKey(1, 'kilter', 'climb-1')[0]] },
      { queryKey: [userVideosKey(1, 'alex', 20)[0]] },
      { queryKey: [videoFeedKey(1, null)[0]] },
      { queryKey: [climbVideoCountsKey(1, [])[0]] },
      { queryKey: ['crewFeed'] },
      { queryKey: [sessionPageKey(1, 'session-1')[0]], predicate: expect.any(Function) },
      { queryKey: [logExtrasKey(1, ['log-1'])[0]] },
    ]);
  });
});

describe('the sessions on screen', () => {
  it("are asked for their videos again, and what only counts a session's climbs is left alone", async () => {
    const client = new QueryClient();
    const keys = [sessionPageKey(1, 'session-1'), ['sessionDetail', 'session-1']];
    for (const key of keys) {
      client.setQueryData(key, {});
    }
    refreshVideoLists(client);
    expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, false]);
    // Whoever refreshes the session itself has both.
    await client.invalidateQueries({ queryKey: ['sessionDetail', 'session-1'] });
    expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true]);
    client.clear();
  });
});

describe('the videos that are gone', () => {
  it('are told about once, and forgotten for the next account', () => {
    const gone = createGoneVideos();
    const heard = vi.fn();
    const stop = gone.subscribe(heard);
    gone.clear();
    gone.hide([]);
    expect(heard).not.toHaveBeenCalled();
    gone.hide(['one']);
    const after = gone.get();
    gone.hide(['one']);
    expect([heard.mock.calls.length, gone.get() === after]).toEqual([1, true]);
    gone.clear();
    expect([heard.mock.calls.length, gone.get().size]).toEqual([2, 0]);
    stop();
    gone.hide(['two']);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('come back one at a time, when a report did not go through', () => {
    const gone = createGoneVideos();
    const heard = vi.fn();
    gone.hide(['one', 'kim']);
    gone.subscribe(heard);
    gone.show('one');
    gone.show('one');
    expect([[...gone.get()], heard.mock.calls.length]).toEqual([['kim'], 1]);
  });
});
