import { expect, it } from 'vitest';
import type { FiledLog, ReviewClip } from '../review';
import {
  acceptedReadings,
  groupReadings,
  nextReviewClip,
  readClips,
  reconcileEndings,
  reviewEnding,
  tappedOutcome,
} from '../review-groups';
import { suggestOutcomes } from '../suggest-outcome';
import { project } from './fixtures';

const tick = { ...project, tickUuid: 'send' };
const film = (id: string, filmedMs: number): ReviewClip => ({
  id,
  filmedMs,
  addedAt: filmedMs,
  durationMs: 20000,
  width: 540,
  height: 960,
  bytes: 100,
  project: null,
  outcome: null,
});
const early = film('early', 1000);
const late = film('late', 35000);
const high = reviewEnding({ rank: 0.9, anchorMs: 9000 }, early.durationMs)!;
const low = reviewEnding({ rank: 0.1, anchorMs: 8000 }, late.durationMs)!;
const logs = new Map([
  ['send', { status: 'send' as const, at: 60000 }],
  ['different', { status: 'attempt' as const, at: 59000 }],
]);

function review(clips: ReviewClip[], later = low, visited = ['early', 'late'], filed?: ReadonlyMap<string, FiledLog>) {
  const suggested = { project: tick, tickAt: 60000, wallAt: null };
  const matches = new Map(clips.map(({ id }) => [id, { suggested, candidates: [suggested] }]));
  const proposals = suggestOutcomes(clips, matches, logs, filed);
  const scan = reconcileEndings(
    clips.filter((clip) => !clip.outcome),
    proposals,
    {
      hints: new Map([
        ['early', high],
        ['late', later],
      ]),
      visited: new Set(visited),
    },
  );
  const readings = readClips(clips, matches, scan.defaults, scan.hints);
  const earlier = readings.find((row) => row.clip.id === early.id)!;
  const [group] = groupReadings(readings, matches, () => 60000);
  return { earlier, group, saved: acceptedReadings(readings), readings, hints: scan.hints };
}

it.each([false, true])(
  'offers the earlier finish first without moving the logged Send (reversed picker: %s)',
  (reverse) => {
    const { earlier, group, saved, hints, readings } = review(reverse ? [late, early] : [early, late]);
    expect(earlier).toMatchObject({ outcome: null, hint: 'send', isReady: false });
    expect(hints.get(early.id)).toEqual(high);
    expect(tappedOutcome(earlier, group)).toBe('send');
    expect(nextReviewClip(readings, late.id, new Set(), hints)).toBe(earlier);
    expect(saved).toEqual(new Map([[late.id, { project: tick, outcome: 'send', checkFinishBeforePost: true }]]));
  },
);

it('keeps the answer with the take the climber chose', () => {
  const confirmed = review([{ ...early, project: tick, outcome: 'send' }, late]);
  expect(confirmed.saved).toEqual(new Map([[early.id, { project: tick, outcome: 'send' }]]));
  const failed = review([{ ...early, outcome: 'try' }, late]);
  expect(failed.saved.get(early.id)?.outcome).toBe('try');
  expect(failed.saved.get(late.id)?.checkFinishBeforePost).toBe(true);
});

it('keeps Check the finish while waiting or when the later finish also looks like a send', () => {
  expect(review([early, late], low, ['early']).earlier.hint).toBe('check');
  expect(review([early, late], low, ['late']).earlier.hint).toBe('check');
  expect(review([early, late], high).earlier.hint).toBe('check');
});

it('keeps the earlier take unlabelled when the later send is already saved', () => {
  const filed = new Map([['send', { send: 35000 }]]);
  const { earlier, group, saved } = review([early], low, ['early'], filed);
  expect(earlier).toMatchObject({ outcome: null, hint: 'check' });
  expect(saved.size).toBe(0);
  // The last visible row still offers Send on a tap. It never inherits the saved answer.
  expect(tappedOutcome(earlier, group)).toBe('send');
  const explicit = review([{ ...early, outcome: 'send' }], low, ['early'], filed);
  expect(explicit.saved.get(early.id)?.outcome).toBe('send');
});

it('suggests the earlier finish without selecting it after the later attempt is saved', () => {
  const filed = new Map([['send', { attempts: new Set([late.filmedMs!]) }]]);
  const { earlier, group, saved } = review([early], low, ['early'], filed);
  expect(earlier).toMatchObject({ project: tick, outcome: null, isReady: false, hint: 'send' });
  expect(saved.size).toBe(0);
  expect(tappedOutcome(earlier, group)).toBe('send');
  const answered = review([{ ...early, outcome: 'send' }], low, ['early'], filed);
  expect(answered.saved.get(early.id)).toEqual({ project: tick, outcome: 'send' });
});

it('never borrows a different log, manual answer or tied start to prioritise a take', () => {
  const separate = { ...early, project: { ...tick, tickUuid: 'different' } };
  expect(review([separate, late]).earlier.hint).toBe('check');
  expect(review([early, { ...late, outcome: 'send' }]).earlier.hint).toBe('check');
  expect(review([early, { ...late, outcome: 'try' }]).earlier.hint).toBe('check');
  expect(review([early, late, { ...late, id: 'copy' }]).earlier.hint).toBe('check');
});
