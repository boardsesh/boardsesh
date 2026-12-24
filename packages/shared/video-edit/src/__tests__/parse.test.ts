import { describe, expect, it } from 'vitest';
import { defaultEdit, parseVideoEdit, type VideoEdit } from '..';

const clipMs = 90_000;
const saved: VideoEdit = {
  version: 1,
  trim: { startMs: 5_000, endMs: 50_000 },
  muted: true,
  coverAtMs: 6_000,
  layers: [],
};
const roundTrip = (stored: unknown, length = clipMs) => parseVideoEdit(JSON.parse(JSON.stringify(stored)), length);

describe('parseVideoEdit', () => {
  it('reads back what was saved', () => {
    expect(roundTrip(saved)).toEqual(saved);
    expect(roundTrip({ ...saved, coverAtMs: null })).toEqual({ ...saved, coverAtMs: null });
    expect(roundTrip(defaultEdit(640.5), 640.5)).toEqual(defaultEdit(640.5));
  });

  it('drops fields it does not know', () => {
    expect(roundTrip({ ...saved, extra: 1 })).toEqual(saved);
  });

  it('keeps layers of a kind it does not know', () => {
    const layers = [{ id: 'a', kind: 'grade', version: 2, content: { x: 0.5 } }];
    expect(roundTrip({ ...saved, layers })).toEqual({ ...saved, layers });
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'edit'],
    ['a list', [saved]],
    ['another version', { ...saved, version: 2 }],
    ['no trim', { ...saved, trim: null }],
    ['a trim that is a list', { ...saved, trim: [0, 5_000] }],
    ['a trim that is text', { ...saved, trim: { startMs: '0', endMs: '5000' } }],
    ['a negative start', { ...saved, trim: { startMs: -1, endMs: 5_000 }, coverAtMs: null }],
    ['a fraction', { ...saved, trim: { startMs: 5_000.5, endMs: 50_000 } }],
    ['no number', { ...saved, trim: { startMs: Number.NaN, endMs: 50_000 } }],
    ['a trim the wrong way round', { ...saved, trim: { startMs: 50_000, endMs: 5_000 }, coverAtMs: null }],
    ['a trim past the clip', { ...saved, trim: { startMs: 60_000, endMs: 90_001 }, coverAtMs: null }],
    ['a trim that is too long', { ...saved, trim: { startMs: 0, endMs: 60_001 } }],
    ['a trim that is too short', { ...saved, trim: { startMs: 0, endMs: 999 }, coverAtMs: null }],
    ['sound that is not a yes or no', { ...saved, muted: 'yes' }],
    ['a cover outside the trim', { ...saved, coverAtMs: 4_999 }],
    ['a cover that is missing', { ...saved, coverAtMs: undefined }],
    ['layers that are not a list', { ...saved, layers: {} }],
    ['a layer without an id', { ...saved, layers: [{ kind: 'grade', version: 1, content: null }] }],
    ['a layer that is nothing', { ...saved, layers: [null] }],
  ])('refuses %s', (_, stored) => {
    expect(parseVideoEdit(stored, clipMs)).toBeNull();
  });

  it('refuses everything for a clip without a length', () => {
    expect(parseVideoEdit(saved, Number.NaN)).toBeNull();
    expect(parseVideoEdit(saved, 0)).toBeNull();
  });
});
