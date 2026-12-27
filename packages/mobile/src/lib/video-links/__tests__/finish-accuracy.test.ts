import { expect, it } from 'vitest';
import type { VideoLink } from '../../../../modules/video-intake/src/library-contract';
import { compareFinishes, markSends } from '../finish-accuracy';
import type { FinishMeasurement, FinishSample } from '../finish-summary';
import type { FinishBatch } from '../measure-finishes';

const version = { durationMs: 20_000, width: 640, height: 480, bytes: null, edited: true, editedAtMs: 80 };
const video = (name: string) => ({ link: ('ph://' + name) as VideoLink, version });
const first = video('first');
const second = video('second');
const third = video('third');
const batch = (videos: FinishBatch['videos'], requested = videos.length) => ({ requested, videos });
const original = batch([first, second, third]);

it('matches the same versions in original order even with identical durations and reordered picks', () => {
  expect(markSends(original, batch([third, first]))).toEqual([true, false, true]);
});

it('rejects partial, duplicate, unknown and edited picks instead of filling in guesses', () => {
  for (const selection of [
    batch([]),
    original,
    batch([second], 2),
    batch([second, second]),
    batch([video('other')]),
    batch([{ ...first, version: { ...version, width: 800 } }]),
    batch([{ ...first, version: { ...version, editedAtMs: 90 } }]),
    batch([{ ...first, version: { ...version, editedAtMs: null } }]),
  ]) {
    expect(markSends(original, selection)).toBeUndefined();
  }
  expect(markSends(batch([first, second], 3), batch([first]))).toBeUndefined();
  expect(markSends(batch([first, first]), batch([first]))).toBeUndefined();
});

function run(...priorities: FinishSample['priority'][]): FinishMeasurement {
  return {
    group: 'mixed',
    status: 'complete',
    requested: priorities.length,
    skipped: 0,
    elapsedMs: 3000,
    samples: priorities.map((priority) => ({
      priority,
      durationMs: 20_000,
      scanMs: 500,
      openMs: 50,
      crowded: priority === 'check',
      loop: priority === 'manual' ? undefined : { startMs: 2000, endMs: 7000 },
      uri: 'ph://private',
    })),
  };
}

it('counts every marked send below top priority as a miss, including crowded and manual review', () => {
  const measurement = run('possible', 'check', 'replay', 'possible', 'manual', 'possible', 'check');
  const result = compareFinishes([true, true, true, false, true, true, false], measurement);
  expect(result.text.split('\n')).toEqual([
    'Tester marks · Sends 5 · Attempts 2',
    'Top priority · Hits 2 · False alarms 1 · Missed sends 3',
    'Precision 2/3 (66.7%) · Recall 2/5 (40.0%)',
  ]);
});

it('distinguishes no top results from top results that were all false alarms', () => {
  const marks = [false, true];
  expect(compareFinishes(marks, run('manual', 'manual')).text).toContain('Precision unavailable · Recall 0/1 (0.0%)');
  expect(compareFinishes(marks, run('possible', 'check')).text).toContain('Precision 0/1 (0.0%) · Recall 0/1 (0.0%)');
});

it('compares the same clips on a repeat even when the top count stays constant', () => {
  const marks = [true, false, false];
  const forward = run('possible', 'check', 'replay');
  const { baseline } = compareFinishes(marks, forward);
  expect(compareFinishes(marks, run('manual', 'check', 'possible'), baseline).text).toContain(
    'Repeat only · same top priority decision for 3 of 3 videos',
  );
  expect(compareFinishes(marks, forward, baseline).text).toContain('1 of 3 videos');
});

it('reports lost and gained suggestions separately when totals and durations stay the same', () => {
  const baseline = run('possible', 'manual');
  const repeat = compareFinishes(undefined, baseline, baseline);
  expect(repeat.text.split('\n')).toEqual([
    'Repeat only · same top priority decision for 0 of 2 videos',
    'Replays · 0 on both runs · 0 moved over 250 ms · 1 lost · 1 gained',
    'Trims · 0 on both runs · 0 moved over 250 ms · 0 lost · 0 gained',
  ]);
});

it('checks both ends of an interval and counts a shift just once past the 250 ms tolerance', () => {
  const measurement = run('possible', 'possible', 'possible', 'possible');
  const sample = measurement.samples[0];
  const shifted = (start: number, end: number) => ({
    ...sample,
    loop: { startMs: 2000 + start, endMs: 7000 + start },
    trim: { startMs: 1000 + start, endMs: 15000 + end },
  });
  const baseline = { ...measurement, samples: Array.from({ length: 4 }, () => shifted(0, 0)) };
  const reverse = {
    ...measurement,
    samples: [shifted(250, -250), shifted(-251, 0), shifted(0, 251), shifted(251, -251)],
  };
  const { text } = compareFinishes(undefined, reverse, baseline);
  expect(text).toContain('Replays · 4 on both runs · 2 moved over 250 ms');
  expect(text).toContain('Trims · 4 on both runs · 3 moved over 250 ms');
  expect(text).not.toMatch(/IMG|ph:|private|15000|2251|Precision|Recall/);
});

it('rejects an incomplete or incompatible baseline even without outcome marks', () => {
  const complete = run('possible', 'check');
  const changed = { ...complete.samples[0], durationMs: 15000 };
  for (const first of [
    run('possible'),
    { ...complete, status: 'interrupted' },
    { ...complete, group: 'sends' },
    { ...complete, samples: [changed, complete.samples[1]] },
  ] satisfies FinishMeasurement[]) {
    expect(compareFinishes(undefined, complete, first).text).toContain('No comparison');
  }
});

it('withholds both scores and repeat agreement when calls cannot be paired', () => {
  const marks = [true, false];
  const complete = run('possible', 'check');
  for (const change of [
    { status: 'stopped' },
    { status: 'interrupted' },
    { status: 'cooling' },
    { skipped: 1, samples: complete.samples.slice(1) },
    { skipped: 1 },
    { samples: [] },
    { requested: 3 },
    { group: 'sends' },
  ] satisfies Partial<FinishMeasurement>[]) {
    for (const previous of [undefined, complete]) {
      const comparison = compareFinishes(marks, { ...complete, ...change }, previous);
      expect(comparison).toEqual({ text: 'No comparison. Every selected video must finish the check.' });
    }
  }
});
