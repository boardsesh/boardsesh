import { describe, expect, it } from 'vitest';
import { GHOST_AT_REST } from '@boardsesh/video-compare';
import { parseComparison } from '../parse-comparison';
import { comparison } from './comparison-fixture';

const stored = (changes: Record<string, unknown>) => ({ ...comparison(), ...changes });

describe('parseComparison', () => {
  it('reads back what was saved', () => {
    for (const saved of [comparison(), comparison({ other: { kind: 'try' }, mode: 'ghost' })]) {
      expect(parseComparison(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    }
  });

  it.each([2, 1, 0.5, 0.25])('restores playback at %s× and ignores unknown speeds', (rate) => {
    const saved = comparison({ rate });
    expect(parseComparison(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(parseComparison(stored({ rate: 9 }))?.rate).toBeUndefined();
  });

  it('never takes a pair for two tries of their own that does not say so', () => {
    for (const other of [{ kind: 'friend' }, {}]) {
      expect(parseComparison(stored({ other }))?.other).toEqual({ kind: 'climber', name: null, reel: null });
    }
  });

  it('takes a climber whose video came from somewhere else than a reel', () => {
    const { other } = parseComparison(stored({ other: { kind: 'climber', name: 7 } })) ?? {};
    expect(other).toEqual({ kind: 'climber', name: null, reel: null });
  });

  it('keeps which posted video it was made of', () => {
    const other = { kind: 'climber', name: 'Sam', reel: null, video: 'theirs' };
    expect(parseComparison(stored({ other }))?.other).toEqual(other);
    expect(parseComparison(stored({ other: { ...other, video: 7 } }))?.other).toEqual({ ...other, video: undefined });
  });

  it('opens nothing it does not understand', () => {
    const { videos } = comparison();
    for (const unreadable of [
      null,
      'text',
      [],
      {},
      stored({ version: 2 }),
      stored({ id: 7 }),
      stored({ climb: null }),
      stored({ savedAt: 'yesterday' }),
      stored({ videos: { a: videos.a } }),
      stored({ videos: { ...videos, b: { ...videos.b, seconds: 0 } } }),
      stored({ videos: { ...videos, b: { ...videos.b, crop: { x: 0, y: 0, zoom: 0.5 } } } }),
    ]) {
      expect(parseComparison(unreadable)).toBeNull();
    }
  });

  it('does not know the size of a video whose record leaves it out', () => {
    const { videos } = comparison();
    const { bytes: _bytes, ...b } = videos.b;
    expect(parseComparison(stored({ videos: { ...videos, b } }))?.videos.b.bytes).toBeNull();
  });

  it('never follows a file name out of its folder', () => {
    const { videos } = comparison();
    for (const file of ['../secret.db', '/etc/passwd.txt', 'a/b.mp4', '..', 'clip']) {
      expect(parseComparison(stored({ videos: { ...videos, b: { ...videos.b, file } } }))).toBeNull();
    }
  });

  it('allows only an opaque library id with a nonnegative offset and no cache file', () => {
    const { videos } = comparison();
    const id = 'accba869-f2ea-4b0e-b97d-f964f7ca2074';
    const a = { ...videos.a, file: '', attempt: { id, startMs: 1500 } };
    expect(parseComparison(stored({ videos: { ...videos, a } }))?.videos.a).toEqual(a);
    for (const attempt of [null, {}, { id: '../a', startMs: 0 }, { id, startMs: -1 }, { id, startMs: Infinity }]) {
      expect(parseComparison(stored({ videos: { ...videos, a: { ...a, attempt } } }))).toBeNull();
    }
    expect(parseComparison(stored({ videos: { ...videos, a: { ...a, file: 'mine.mp4' } } }))).toBeNull();
  });

  it('keeps the moves it can use and drops the rest', () => {
    const good = { id: 'hold', at: { a: 5, b: 7 }, ghost: GHOST_AT_REST };
    const moves = [
      good,
      { id: 'no-ghost', at: { a: 6, b: 8 } },
      { id: 'late', at: { a: 99, b: 9 }, ghost: GHOST_AT_REST },
      { id: 'flat', at: { a: 8, b: 9 }, ghost: { ...GHOST_AT_REST, scale: 0 } },
    ];
    expect(parseComparison(stored({ moves }))?.moves).toEqual([good]);
    expect(parseComparison(stored({ moves: 'none' }))?.moves).toEqual([]);
  });
});
