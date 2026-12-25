import { describe, expect, it } from 'vite-plus/test';
import {
  mergeWatches,
  MOST_REPLAYS,
  MOST_WATCHED_MS,
  type Look,
  type StoredWatch,
} from '../services/hosted-beta/merge-watches';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 25, 10, minute));
const how = { furthestMs: 0, watchedMs: 0, replays: 0, slowedDown: false, openedClimb: false, putOnBoard: false };
const look = (minute: number, detail: Partial<typeof how> | null = {}): Look => ({
  videoId: 'video',
  watchedAt: at(minute),
  happenedAt: at(minute),
  detail: detail && { ...how, ...detail },
});
const allowed = at(0);
/** Sends these one after the other, each with what the one before left behind. */
const sendAll = (sends: Look[][], since: Date | null = allowed) =>
  sends.reduce<StoredWatch | undefined>((stored, looks) => mergeWatches(stored, looks, since), undefined)!;

describe('what is kept about a video', () => {
  const early = look(1, { furthestMs: 9000, watchedMs: 4000, replays: 1, slowedDown: true });
  const late = look(5, { furthestMs: 2000, watchedMs: 3000, replays: 2, putOnBoard: true });
  const both = {
    firstWatchedAt: at(1),
    lastWatchedAt: at(5),
    furthestMs: 9000,
    watchedMs: 7000,
    replays: 3,
    slowedDown: true,
    openedClimb: false,
    putOnBoard: true,
  };

  it('adds up what comes later, and is the same in one go, in any order', () => {
    expect(sendAll([[early], [late]])).toEqual(both);
    expect(sendAll([[early, late]])).toEqual(both);
    expect(sendAll([[late, early]])).toEqual(both);
  });

  it('counts the same thing once, however often it is sent', () => {
    expect(sendAll([[early], [early], [late], [early, late], [late]])).toEqual(both);
    expect(sendAll([[early, early, late]])).toEqual(both);
  });

  it('never goes back for something older, and leaves it out of the sums', () => {
    expect(sendAll([[late], [early]])).toEqual({ ...both, watchedMs: 3000, replays: 2 });
  });

  it('stops counting at a limit', () => {
    const forever = { watchedMs: MOST_WATCHED_MS, replays: MOST_REPLAYS };
    expect(sendAll([[look(1, forever)], [look(2, forever)]])).toMatchObject(forever);
  });
});

describe('how they watched', () => {
  const nothing = {
    furthestMs: null,
    watchedMs: null,
    replays: null,
    slowedDown: null,
    openedClimb: null,
    putOnBoard: null,
  };

  it('is left out when analytics is not allowed, when the phone says nothing, and from before the yes', () => {
    const times = { firstWatchedAt: at(3), lastWatchedAt: at(3) };
    expect(sendAll([[look(3, { watchedMs: 10 })]], null)).toEqual({ ...times, ...nothing });
    expect(sendAll([[look(3, null)]])).toEqual({ ...times, ...nothing });
    expect(sendAll([[look(3, { watchedMs: 10 })]], at(4))).toEqual({ ...times, ...nothing });
    expect(sendAll([[look(4, { watchedMs: 10 })]], at(4))).toMatchObject({ watchedMs: 10 });
  });

  it('goes, with what is stored, once analytics is not allowed any more', () => {
    const stored = sendAll([[look(1, { watchedMs: 10 })]]);
    expect(mergeWatches(stored, [look(2, { watchedMs: 5 })], null)).toEqual({
      firstWatchedAt: at(1),
      lastWatchedAt: at(2),
      ...nothing,
    });
  });

  it('goes by our clock, and the same look is told by the clock of the phone', () => {
    const early = { ...look(30, { watchedMs: 10 }), happenedAt: at(1) };
    expect(sendAll([[early]], at(2))).toMatchObject({ lastWatchedAt: at(30), watchedMs: null });
    expect(sendAll([[early], [{ ...early, happenedAt: at(3) }]])).toMatchObject({ watchedMs: 10 });
  });

  it('stays when a look says nothing about it', () => {
    expect(sendAll([[look(1, { watchedMs: 10, replays: 1 })], [look(2, null)]])).toMatchObject({
      lastWatchedAt: at(2),
      watchedMs: 10,
      replays: 1,
    });
  });
});
