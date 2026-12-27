import { describe, expect, it, vi } from 'vitest';
import { buildTimeline, type LinedUpMove } from '@boardsesh/video-compare';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import type { ComparedVideo } from '../../../lib/video-compare/comparison';

const native = vi.hoisted(() => ({
  composePair: vi.fn(async () => ({ uri: 'made' })),
  edit: () => {},
  snapshotView: () => {},
  reserveCut: () => 'one',
  cancelCut: () => {},
  addListener: () => ({ remove: () => {} }),
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => native }));
vi.mock('react-native', () => ({ findNodeHandle: () => null }));

import { composePair } from '../../../../modules/video-cut/src/pair';
import { exportPlan, lookOf, SPLIT_STAGE, type ExportWords, type ShownComparison } from '../export-plan';

const MOVES: LinedUpMove[] = [
  { id: 'hold', at: { a: 5, b: 7 }, ghost: { x: 0.2, y: -0.1, scale: 1.2, turn: 5 } },
  { id: 'crux', at: { a: 9, b: 15 }, ghost: { x: 0, y: 0, scale: 1, turn: 0 } },
];
const { videos: VIDEOS } = comparison();

function shown({
  a = {},
  b = {},
  moves = MOVES,
  ...changes
}: Partial<Omit<ShownComparison, 'videos'>> & { a?: Partial<ComparedVideo>; b?: Partial<ComparedVideo> } = {}) {
  const videos = { a: { ...VIDEOS.a, ...a }, b: { ...VIDEOS.b, ...b } };
  const timeline = buildTimeline({ seconds: { a: videos.a.seconds, b: videos.b.seconds }, moves });
  return { id: 'one', mode: 'split', videos, timeline, moves, fade: 0.5, hasHandle: true, ...changes } as const;
}
const sidesOf = (plan: ReturnType<typeof exportPlan>) => {
  const [b, a] = plan.sides;
  return { a, b };
};
const right = ({ left, width }: { left: number; width: number }) => left + width;

describe('exportPlan', () => {
  it('is a request that the phone takes, whatever is compared', async () => {
    const sideways = { width: 1920, height: 1080 };
    const cases = [
      shown(),
      shown({ mode: 'ghost' }),
      shown({ moves: [] }),
      shown({ a: { ...sideways, crop: { x: 1, y: 0, zoom: 3 } }, b: sideways }),
      shown({ mode: 'ghost', a: sideways, b: { attempt: { id: 'x', startMs: 3210 } } }),
      shown({ a: { seconds: 170 }, b: { seconds: 171 }, moves: [] }),
    ];
    for (const each of cases) {
      const plan = exportPlan(each);
      const [below, above] = plan.sides.map((side) => ({ ...side, sourceUri: 'file:///a' }));
      const layers = plan.layers.map((layer) => ({ ...layer, imageUri: 'file:///a.png' }));
      await expect(composePair({ ...plan, sides: [below, above], layers })).resolves.toEqual({ uri: 'made' });
      for (const { side, crop, frame, clip } of plan.sides) {
        const isWhole = [crop.left, crop.top].every((edge) => edge >= 0);
        expect(isWhole && right(crop) <= 1.0001 && crop.top + crop.height <= 1.0001).toBe(true);
        // Nobody gets stretched.
        const { width, height } = each.videos[side];
        const cut = (crop.width * width) / (crop.height * height);
        expect((frame.width * 1080) / (frame.height * 1920)).toBeCloseTo(cut, 4);
        expect(clip.width).toBeGreaterThan(0);
      }
    }
  });

  it('puts Split side by side between the words, their own on the left', () => {
    const plan = exportPlan(shown());
    const { a, b } = sidesOf(plan);
    expect(a.side).toBe('a');
    expect(a.frame).toEqual(a.clip);
    expect(a.frame.left).toBe(0);
    expect(b.frame.left).toBeGreaterThan(right(a.frame));
    expect(right(b.frame)).toBeCloseTo(1);
    expect(a.frame.top).toBeCloseTo(SPLIT_STAGE.top / 1920);
    expect(a.frame.height).toBeCloseTo(SPLIT_STAGE.height / 1920);
    expect(a.keyframes).toBeUndefined();
    expect(b.keyframes).toBeUndefined();
  });

  it('puts two that were filmed sideways above each other', () => {
    const sideways = { width: 1920, height: 1080 };
    const { a, b } = sidesOf(exportPlan(shown({ a: sideways, b: sideways })));
    expect(a.frame.width).toBeCloseTo(1);
    expect(b.frame.top).toBeGreaterThan(a.frame.top + a.frame.height);
  });

  it('takes the crop from the other side of a video that was flipped', () => {
    const crop = { x: 0.2, y: 0.5, zoom: 2 };
    const { a } = sidesOf(exportPlan(shown({ a: { crop } })));
    const flipped = sidesOf(exportPlan(shown({ a: { crop, flipped: true } }))).a;
    expect(flipped.flipped).toBe(true);
    expect(flipped.crop.left).toBeCloseTo(1 - right(a.crop));
    expect(flipped.crop.width).toBeCloseTo(a.crop.width);
  });

  it('lays the ghost over the other one the way it is on screen', () => {
    const { a, b } = sidesOf(exportPlan(shown({ mode: 'ghost', fade: 0.3 })));
    expect(b.frame).toEqual({ left: 0, top: 0, width: 1, height: 1 });
    expect(b.keyframes).toBeUndefined();
    expect(a.keyframes?.map(({ opacity }) => opacity)).toEqual([0.3, 0.3]);
    expect(a.keyframes?.[0]).toMatchObject({ x: 0.2, y: -0.1, scale: 1.2, turn: 5 });
    expect(a.crop).toEqual({ left: 0, top: 0, width: 1, height: 1 });
  });

  it('keeps the ghost and the mark within the other video when that one leaves bars', () => {
    const plan = exportPlan(shown({ mode: 'ghost', b: { width: 1080, height: 1080 } }));
    const { a, b } = sidesOf(plan);
    expect(a.clip).toEqual(b.frame);
    expect(a.frame.width).toBeLessThan(b.frame.width);
    const marks = plan.layers.filter(({ picture }) => picture === 'mark');
    expect(marks.every(({ centerY }) => centerY > b.frame.top && centerY < b.frame.top + b.frame.height)).toBe(true);
    // A share of the smaller frame becomes a smaller share of the whole picture.
    expect(a.keyframes?.[0].y).toBeCloseTo(-0.1 * b.frame.height);
  });

  it('starts in the file where their try was trimmed', () => {
    const plain = sidesOf(exportPlan(shown())).a;
    const trimmed = sidesOf(exportPlan(shown({ a: { attempt: { id: 'x', startMs: 2500 } } }))).a;
    expect(trimmed.segments.map(({ from }) => from)).toEqual(plain.segments.map(({ from }) => from + 2.5));
  });

  it('shows the words all the time, and a mark at every moment', () => {
    const { layers, seconds } = exportPlan(shown());
    const [words, ...marks] = layers;
    expect(words).toMatchObject({ picture: 'words', width: 1, startSeconds: 0, endSeconds: null });
    expect(marks.length).toBeGreaterThan(Math.floor(seconds / 4) - 1);
    marks.slice(1).forEach(({ startSeconds }, index) => expect(startSeconds).toBe(marks[index].endSeconds));
    expect(marks.at(-1)?.endSeconds).toBeNull();
  });

  it('keeps it light enough for Reels only while Reels would take it', () => {
    expect(exportPlan(shown()).maxBytes).toBe(45_000_000);
    expect(exportPlan(shown({ a: { seconds: 90 }, moves: [] })).maxBytes).toBeUndefined();
  });
});

describe('lookOf', () => {
  const WORDS: ExportWords = {
    mode: 'split',
    title: 'Proud Mary',
    subtitle: 'V5 · 40°',
    names: { a: 'Try 1', b: 'Try 2' },
    isStacked: false,
    handle: 'sam',
  };
  const look = (changes: Parameters<typeof shown>[0] = {}, words: Partial<ExportWords> = {}) => {
    const pair = shown(changes);
    return lookOf(exportPlan(pair), { ...WORDS, ...words }, pair.videos);
  };

  it('is the same for the same comparison', () => {
    expect(look()).toBe(look());
    expect(look()).toMatch(/^[\da-f]{8}$/);
  });

  it('is another one after any change that shows', () => {
    const looks = [
      look(),
      look({ mode: 'ghost' }),
      look({ mode: 'ghost', fade: 0.4 }),
      look({ moves: [] }),
      look({ a: { flipped: true } }),
      look({ b: { crop: { x: 0.1, y: 0.5, zoom: 2 } } }),
      look({ a: { file: 'another.mov' } }),
      look({ a: { attempt: { id: 'x', startMs: 0, version: '2' } } }),
      look({}, { handle: null }),
      look({}, { title: 'Another' }),
    ];
    expect(new Set(looks).size).toBe(looks.length);
  });
});
