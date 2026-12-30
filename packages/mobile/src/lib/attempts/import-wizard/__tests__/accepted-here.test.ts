import { beforeEach, expect, it, vi } from 'vitest';

const scan = vi.hoisted(() => ({ archive: null as unknown, readings: new Map<string, object>() }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../ending-scan-engine', () => ({ endingScan: { state: () => scan } }));

import type { Archive } from '../../archive';
import { climb, film } from '../../check-questions/__tests__/import';
import type { ReadClip } from '../../review-groups';
import { setShownTrim } from '../../shown-trims';
import { acceptedHere } from '../accepted-here';

const trim = { startMs: 2000, endMs: 9000 };
const clip = (id: string) => film(id, 0, { durationMs: 20_000, project: climb('one'), outcome: 'try' });
const readingWith = (opening: object) => ({ listedMs: 20_000, opening });
const sure = ['a', 'b'].map(
  (id) => ({ clip: clip(id), project: climb('one'), outcome: 'try', isReady: true }) as unknown as ReadClip,
);
let archive: Archive;
const trims = (about = ['a', 'b']) =>
  [...acceptedHere(archive, sure, {}, about)].flatMap(([id, save]) => (save.trim ? [[id, save.trim]] : []));

beforeEach(() => {
  archive = {} as Archive;
  scan.archive = archive;
  scan.readings = new Map(['a', 'b'].map((id) => [id, readingWith(trim)]));
});

it('cuts the video whose card showed it, and not the rest of its group', () => {
  expect(trims()).toEqual([]);
  setShownTrim(archive, 'a', trim);
  expect(trims()).toEqual([['a', trim]]);
  // One that the answer only settled besides stays whole, also when it was on screen before.
  expect(trims(['b'])).toEqual([]);
});

it('gives no cut that a reading brought after the answer', () => {
  setShownTrim(archive, 'a', trim);
  scan.readings.set('a', readingWith({ ...trim, startMs: 4000 }));
  expect(trims()).toEqual([]);
});

it('gives none that they took off, or that another account saw', () => {
  setShownTrim(archive, 'a', trim);
  setShownTrim(archive, 'a', null);
  setShownTrim({} as Archive, 'b', trim);
  expect(trims()).toEqual([]);
});
