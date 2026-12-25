import { beforeEach, describe, expect, it } from 'vitest';
import { WatchLook, type Look } from '../watch-look';

const START = Date.parse('2026-12-25T18:00:00.000Z');
let clock: number;
let allow: string | null | undefined;
let kept: { look: Look; generation: number }[];
const consent = new Set<() => void>();
const answer = (next: typeof allow) => {
  allow = next;
  consent.forEach((listener) => listener());
};

const createLook = () =>
  new WatchLook({
    now: () => clock,
    detailAllow: () => allow,
    onConsent: (listener) => {
      consent.add(listener);
      return () => consent.delete(listener);
    },
    keep: (look, generation) => kept.push({ look, generation }),
  });
/** The player reports from here to there, 20 times a second of the video at normal speed. */
function plays(look: WatchLook, from: number, to: number, rate = 1) {
  for (let step = Math.round(from * 20); step <= Math.round(to * 20); step += 1) {
    look.hear(step / 20, true, rate);
  }
}

beforeEach(() => {
  clock = START;
  allow = 'first';
  kept = [];
  consent.clear();
});

describe('a look at a video', () => {
  it('adds up what really played, by the clock of the video', () => {
    const look = createLook();
    look.arm('video-1', 7);
    plays(look, 0, 4);
    // It stands still while it loads, for a minute. The phone's clock goes back an hour meanwhile.
    look.hear(4, true, 1);
    look.hear(4, false, 1);
    clock -= 3_600_000;
    plays(look, 4, 6);
    look.end();
    expect(kept).toEqual([
      {
        look: {
          id: 'video-1',
          watchedAt: '2026-12-25T17:00:00.000Z',
          furthestMs: 6000,
          watchedMs: 6000,
          replays: 0,
          slowedDown: false,
          openedClimb: false,
          putOnBoard: false,
        },
        generation: 7,
      },
    ]);
  });

  it('takes slow motion for as long as it really takes', () => {
    const look = createLook();
    look.arm('video-1', 1);
    plays(look, 0, 2);
    plays(look, 2, 3, 0.5);
    look.end();
    expect(kept[0].look).toMatchObject({ watchedMs: 4000, furthestMs: 3000, slowedDown: true });
  });

  it('does not count what they skipped, nor a frame they only looked at', () => {
    const look = createLook();
    look.arm('video-1', 1);
    plays(look, 0, 1);
    look.hear(15, false, 1);
    look.end();
    expect(kept[0].look).toMatchObject({ watchedMs: 1000, furthestMs: 1000 });
    look.hear(15, true, 1);
    plays(look, 15, 16);
    look.end();
    expect(kept[1].look).toMatchObject({ watchedMs: 1000, furthestMs: 16_000 });
  });

  it('goes back to the start with its furthest point, and counts the replay', () => {
    const look = createLook();
    look.arm('video-1', 1);
    plays(look, 10, 19.9);
    look.replay(20);
    look.hear(0, false, 1);
    plays(look, 0, 2);
    look.end();
    expect(kept[0].look).toMatchObject({ replays: 1, furthestMs: 20_000, watchedMs: 11_900 });
  });

  it('is nothing until it plays, whatever they did meanwhile', () => {
    const look = createLook();
    look.arm('video-1', 1);
    look.hear(3, false, 1);
    look.hear(3, true, 1);
    look.did('openedClimb');
    look.replay(3);
    look.disarm();
    expect(kept).toEqual([]);
    expect(consent.size).toBe(0);
  });

  it('is nothing for a video that is not to be counted', () => {
    const look = createLook();
    plays(look, 0, 5);
    look.end();
    expect(kept).toEqual([]);
  });

  it('has what they did with the climb', () => {
    const look = createLook();
    look.arm('video-1', 1);
    plays(look, 0, 1);
    look.did('putOnBoard');
    look.disarm();
    look.did('openedClimb');
    expect(kept[0].look).toMatchObject({ putOnBoard: true, openedClimb: false });
  });
});

describe('without analytics it only says that they watched', () => {
  const only = [{ look: { id: 'video-1', watchedAt: '2026-12-25T18:00:00.000Z' }, generation: 1 }];
  const watched = (during: () => void = () => {}) => {
    const look = createLook();
    look.arm('video-1', 1);
    plays(look, 0, 2);
    during();
    look.disarm();
  };

  it.each([null, undefined])('from the start: %s', (none) => {
    allow = none;
    watched();
    expect(kept).toEqual(only);
  });

  it('when they turn it off halfway, also when it is on again by the end', () => {
    watched(() => {
      answer(null);
      answer('first');
    });
    expect(kept).toEqual(only);
  });

  it.each([null, undefined])('when it is only allowed halfway, after %s', (before) => {
    allow = before;
    watched(() => answer('first'));
    expect(kept).toEqual(only);
  });

  it('when it ends under another Allow, though nobody heard of a No in between', () => {
    watched(() => answer('second'));
    expect(kept).toEqual(only);
  });

  it('when nobody told us that they turned it off', () => {
    watched(() => (allow = null));
    expect(kept).toEqual(only);
  });

  it('when it ends while nobody knows what they answered', () => {
    watched(() => answer(undefined));
    expect(kept).toEqual(only);
  });
});

it('goes on with how they watch after a moment in which nobody knew what they answered', () => {
  const look = createLook();
  look.arm('video-1', 1);
  plays(look, 0, 2);
  answer(undefined);
  plays(look, 2, 3);
  answer('first');
  look.end();
  expect(kept[0].look).toMatchObject({ watchedMs: 3000, furthestMs: 3000 });
});
