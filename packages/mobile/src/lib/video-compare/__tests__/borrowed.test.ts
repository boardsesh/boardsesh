import { expect, it } from 'vitest';
import type { Attempt } from '../../attempts/types';
import { borrowed, followEdits } from '../borrowed';
import { comparisonFor } from '../new-comparison';
import { parseComparison } from '../parse-comparison';
import { comparison } from './comparison-fixture';

const id = 'accba869-f2ea-4b0e-b97d-f964f7ca2074';
const version = (changes: object = {}) =>
  JSON.stringify({
    durationMs: 12_000,
    width: 720,
    height: 1280,
    edited: false,
    editedAtMs: null,
    bytes: null,
    ...changes,
  });
const film = (changes: Partial<Attempt> = {}): Attempt => ({
  id,
  boardName: 'kilter',
  climbName: 'Proud Mary',
  climbUuid: 'abc',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: null,
  recordedAt: 5,
  attemptNumber: 1,
  outcome: 'try',
  durationMs: 12_000,
  width: 720,
  height: 1280,
  bytes: 1,
  startMs: 2_000,
  endMs: 10_000,
  coverMs: 3_000,
  local: true,
  cloud: false,
  postId: null,
  link: 'here',
  version: version(),
  ...changes,
});
const other = film({ id: 'bccba869-f2ea-4b0e-b97d-f964f7ca2074' });
const make = (one: Attempt, two: Attempt, known: Parameters<typeof comparisonFor>[0]['known'] = []) => {
  const { owner, climb } = comparison();
  const picked = [borrowed(one), borrowed(two)] as const;
  return comparisonFor({ id: 'new', owner, climb, picked, other: { kind: 'try' }, known, now: 2 });
};
const lined = () => ({ ...make(film(), other).comparison, moves: comparison().moves });

it('finds the moves of two linked videos again, whatever size the phone gives for them', () => {
  expect(make(film({ bytes: 9_000_000, isKept: true }), other, [lined()])).toMatchObject({
    restored: true,
    comparison: { moves: comparison().moves },
  });
  const cropped = film({ version: version({ edited: true, editedAtMs: 7 }) });
  expect(make(cropped, other, [lined()]).restored).toBe(false);
});

it('keeps the version through storage, and reads a comparison without one', () => {
  const saved = lined();
  expect(parseComparison(JSON.parse(JSON.stringify(saved)))?.videos.a.attempt).toEqual({
    id,
    startMs: 2_000,
    version: version(),
  });
  const { a, b } = saved.videos;
  const older = { ...saved, videos: { a: { ...a, attempt: { id, startMs: 2_000 } }, b } };
  expect(parseComparison(older)?.videos.a.attempt).toEqual({ id, startMs: 2_000 });
});

it('starts the clock and the moves again after an edit in their photos', () => {
  const saved = lined();
  const flipped = { ...saved, videos: { ...saved.videos, a: { ...saved.videos.a, flipped: true } } };
  const edited = version({ durationMs: 8_000, edited: true, editedAtMs: 7 });
  const now = film({ version: edited, durationMs: 8_000, startMs: 0, endMs: 8_000 });
  expect(followEdits(flipped, { a: now, b: other })).toEqual({
    ...flipped,
    moves: [],
    videos: {
      a: { ...flipped.videos.a, attempt: { id, startMs: 0, version: edited }, seconds: 8 },
      b: flipped.videos.b,
    },
  });
});

it('leaves everything alone when only the trim changed or the phone can not tell', () => {
  const saved = lined();
  expect(followEdits(saved, { a: film({ startMs: 5_000 }), b: undefined })).toBe(saved);
  expect(followEdits(saved, { a: film({ version: undefined }) })).toBe(saved);
  const files = comparison();
  expect(followEdits(files, { a: film() })).toBe(files);
});

it('takes the version over from a file that went to their photos since, and sees an edit from before that', () => {
  const saved = lined();
  const { a, b } = saved.videos;
  const file = { ...saved, videos: { a: { ...a, attempt: { id, startMs: 2_000 } }, b } };
  expect(followEdits(file, { a: film(), b: other })).toEqual(saved);
  const edited = version({ durationMs: 8_000, edited: true });
  const now = film({ version: edited, durationMs: 8_000, startMs: 0, endMs: 8_000 });
  expect(followEdits(file, { a: now, b: other })).toMatchObject({
    moves: [],
    videos: { a: { seconds: 8, attempt: { version: edited } } },
  });
});

it('finds the moves again of films that the phone measures a little differently as links', () => {
  const file = (one: Attempt) => ({ ...one, link: undefined, version: undefined });
  const saved = { ...make(file(film()), file(other)).comparison, moves: comparison().moves };
  const measured = film({ durationMs: 12_033, endMs: 10_033, version: version({ durationMs: 12_033 }) });
  expect(make(measured, other, [saved])).toMatchObject({ restored: true, comparison: { moves: saved.moves } });
  const followed = followEdits(saved, { a: measured, b: other });
  expect(followed.moves).toEqual(saved.moves);
  expect(followed.videos.a.seconds).toBeCloseTo(8.033);
  expect(make(measured, other, [followed]).restored).toBe(true);
});

it('sees an edit from before it had a version by what is missing, where the phone does not say it', () => {
  const file = { ...film(), link: undefined, version: undefined };
  const saved = { ...make(file, other).comparison, moves: comparison().moves };
  const cut = film({ durationMs: 5_000, startMs: 0, endMs: 5_000, version: version({ durationMs: 5_000 }) });
  expect(followEdits(saved, { a: cut, b: other })).toMatchObject({ moves: [], videos: { a: { seconds: 5 } } });
});

it('says when a try was filmed, and nothing about one that nobody knows it of', () => {
  expect(borrowed(film()).filmedMs).toBe(5);
  expect(borrowed(film({ undated: { sessionId: 'evening' } })).filmedMs).toBeNull();
});
