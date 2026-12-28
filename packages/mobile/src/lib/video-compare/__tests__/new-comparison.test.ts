import { describe, expect, it } from 'vitest';
import { comparisonFor, usableVideo, type PickedVideo } from '../new-comparison';
import type { ComparedWith } from '../comparison';
import { comparison } from './comparison-fixture';

const { climb } = comparison();
const first: PickedVideo = { uri: 'cache/1.mov', seconds: 12.5, width: 1080, height: 1920, bytes: 25_000_000 };
const second: PickedVideo = { uri: 'cache/2.mov', seconds: 17, width: 1080, height: 1920, bytes: 34_000_000 };
const REEL = { kind: 'climber', name: '@alex', reel: 'https://www.instagram.com/reel/bbb/' } as const;
const TRY: ComparedWith = { kind: 'try' };
const make = (
  picked: readonly [PickedVideo, PickedVideo],
  known = [saved({ other: TRY })],
  other: ComparedWith = TRY,
) => comparisonFor({ id: 'new', owner: 'me', climb, picked, other, known, now: 2000 });

/** An earlier comparison of the same two videos, with its second one flipped. */
function saved(changes: Parameters<typeof comparison>[0] = {}) {
  const { videos } = comparison();
  return comparison({
    videos: {
      a: { ...videos.a, seconds: 12.5, bytes: first.bytes, file: 'old-1.mov' },
      b: { ...videos.b, seconds: 17, bytes: second.bytes, file: 'old-2.mov', flipped: true },
    },
    ...changes,
  });
}

describe('usableVideo', () => {
  it('reads the length in seconds, and refuses a file without a length or a size', () => {
    const asset = { uri: 'one', width: 1080, height: 1920, duration: 12500 };
    const video = { uri: 'one', seconds: 12.5, width: 1080, height: 1920 };
    expect(usableVideo({ ...asset, fileSize: 900 })).toEqual({ ...video, bytes: 900 });
    expect(usableVideo(asset)).toEqual({ ...video, bytes: null });
    expect(usableVideo({ uri: 'one', width: 1080, height: 1920, duration: null })).toBeNull();
    expect(usableVideo({ uri: 'one', width: 0, height: 0, duration: 12500 })).toBeNull();
  });
});

describe('comparisonFor', () => {
  it('starts two tries of your own as a ghost, in the order they were picked', () => {
    const { comparison: made, pair, restored } = make([second, first], []);
    expect(restored).toBe(false);
    expect(made).toMatchObject({ id: 'new', owner: 'me', other: { kind: 'try' }, mode: 'ghost', moves: [], climb });
    expect([made.videos.a.seconds, made.videos.b.seconds]).toEqual([17, 12.5]);
    expect(pair).toEqual({ a: second, b: first });
  });

  it('finds the moves of the same two videos again, whichever was picked first', () => {
    for (const picked of [[first, second] as const, [second, first] as const]) {
      const { comparison: made, pair, restored } = make(picked);
      expect(restored).toBe(true);
      expect(made).toEqual({ ...saved(), other: TRY, savedAt: 2000 });
      // Each file goes back to the side its moves were lined up on.
      expect(pair).toEqual({ a: first, b: second });
    }
  });

  it('starts over for other footage that was cut to the same length, and when it can not tell', () => {
    expect(make([first, { ...second, bytes: 34_000_001 }]).restored).toBe(false);
    expect(make([first, { ...second, bytes: null }]).restored).toBe(false);
    const { videos } = saved();
    const unknown = saved({ videos: { ...videos, b: { ...videos.b, bytes: null } } });
    expect(make([first, { ...second, bytes: null }], [unknown])).toMatchObject({
      restored: false,
      comparison: { id: 'new', moves: [] },
    });
  });

  it('restores the same two borrowed IDs in either order, never a similar video or another trim', () => {
    const one = { ...first, attempt: { id: 'one', startMs: 800 } };
    const two = { ...first, attempt: { id: 'two', startMs: 800 } };
    const result = make([one, two], []);
    const known = [{ ...result.comparison, rate: 0.5, moves: comparison().moves }];
    expect(make([two, one], known)).toMatchObject({
      restored: true,
      comparison: { rate: 0.5, moves: comparison().moves },
      pair: { a: one, b: two },
    });
    expect(make([one, first], known).restored).toBe(false);
    expect(make([one, { ...two, attempt: { ...two.attempt, startMs: 1200 } }], known).restored).toBe(false);
    expect(make([one, { ...two, attempt: { ...two.attempt, id: 'three' } }], known).restored).toBe(false);
    expect(make([one, two], [{ ...known[0], owner: 'someone-else' }]).restored).toBe(false);
  });

  it('starts a reel beside your own try, because it was filmed from somewhere else', () => {
    const { comparison: made, pair } = make([second, first], [], REEL);
    expect(made).toMatchObject({ other: REEL, mode: 'split', moves: [] });
    expect(pair).toEqual({ a: second, b: first });
  });

  it('finds the moves of a reel again, but never with the two climbers swapped', () => {
    const known = [saved({ other: { ...REEL, name: '@alex.old', reel: 'https://instagram.com/reel/bbb?igsh=1' } })];
    const again = make([first, second], known, REEL);
    expect(again.restored).toBe(true);
    // Whoever is named on the reel now, by the link it has now.
    expect(again.comparison).toEqual({ ...saved(), other: REEL, savedAt: 2000 });
    expect(make([second, first], known, REEL).restored).toBe(false);
  });

  it('leaves a pair with another reel alone, and one of your own tries, whatever their length', () => {
    for (const known of [saved(), saved({ other: TRY })]) {
      expect(make([first, second], [known], REEL)).toMatchObject({
        restored: false,
        comparison: { id: 'new', other: REEL, moves: [] },
      });
    }
    expect(make([first, second], [saved()]).comparison).toMatchObject({ id: 'new', other: TRY });
  });

  it('finds the moves again for the same video of another climber from their photos', () => {
    const picked: ComparedWith = { kind: 'climber', name: null, reel: null };
    const known = [saved({ other: picked })];
    expect(make([first, second], known, picked)).toMatchObject({ restored: true, comparison: { other: picked } });
    // Whose is whose is certain here, and two tries or a reel are another pair.
    expect(make([second, first], known, picked).restored).toBe(false);
    expect(make([first, second], known, REEL).restored).toBe(false);
    expect(make([first, second], known).restored).toBe(false);
  });

  it('starts over for another video, another climb or another board', () => {
    expect(make([first, { ...second, seconds: 17.1 }]).restored).toBe(false);
    expect(make([first, { ...second, width: 720, height: 1280 }]).restored).toBe(false);
    expect(make([first, second], [saved({ other: TRY, climb: { ...climb, uuid: 'other' } })]).restored).toBe(false);
    expect(make([first, second], [saved({ other: TRY, climb: { ...climb, boardName: 'tension' } })]).restored).toBe(
      false,
    );
  });
});
