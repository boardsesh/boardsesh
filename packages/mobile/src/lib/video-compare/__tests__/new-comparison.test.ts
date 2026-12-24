import { describe, expect, it } from 'vitest';
import { comparisonFor, usableVideo, type PickedVideo } from '../new-comparison';
import { comparison } from './comparison-fixture';

const { climb } = comparison();
const first: PickedVideo = { uri: 'cache/1.mov', seconds: 12.5, width: 1080, height: 1920 };
const second: PickedVideo = { uri: 'cache/2.mov', seconds: 17, width: 1080, height: 1920 };
const make = (picked: readonly [PickedVideo, PickedVideo], known = [saved()]) =>
  comparisonFor({ id: 'new', owner: 'me', climb, picked, known, now: 2000 });

/** An earlier comparison of the same two videos, with its second one flipped. */
function saved(changes: Parameters<typeof comparison>[0] = {}) {
  const { videos } = comparison();
  return comparison({
    videos: {
      a: { ...videos.a, seconds: 12.5, file: 'old-1.mov' },
      b: { ...videos.b, seconds: 17, file: 'old-2.mov', flipped: true },
    },
    ...changes,
  });
}

describe('usableVideo', () => {
  it('reads the length in seconds, and refuses a file without a length or a size', () => {
    expect(usableVideo({ uri: 'one', width: 1080, height: 1920, duration: 12500 })).toEqual({
      uri: 'one',
      seconds: 12.5,
      width: 1080,
      height: 1920,
    });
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
      expect(made).toEqual({ ...saved(), savedAt: 2000 });
      // Each file goes back to the side its moves were lined up on.
      expect(pair).toEqual({ a: first, b: second });
    }
  });

  it('starts over for another video, another climb or another board', () => {
    expect(make([first, { ...second, seconds: 17.1 }]).restored).toBe(false);
    expect(make([first, { ...second, width: 720, height: 1280 }]).restored).toBe(false);
    expect(make([first, second], [saved({ climb: { ...climb, uuid: 'other' } })]).restored).toBe(false);
    expect(make([first, second], [saved({ climb: { ...climb, boardName: 'tension' } })]).restored).toBe(false);
  });
});
