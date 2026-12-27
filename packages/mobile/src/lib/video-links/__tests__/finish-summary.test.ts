import { describe, expect, it } from 'vitest';
import { finishSoftware, summarizeFinishes, type FinishMeasurement, type FinishSample } from '../finish-summary';

describe('software running the finish check', () => {
  const runtimeVersion = 'A'.repeat(40);
  const updateId = 'ABCDEF00-1111-4222-8333-444444444444';

  it('distinguishes the embedded build from an update on that same runtime', () => {
    const runtime = runtimeVersion.toLowerCase();
    expect(finishSoftware({ runtimeVersion, updateId, isEmbeddedLaunch: true })).toBe(
      `Software · ${runtime} · embedded`,
    );
    expect(finishSoftware({ runtimeVersion, updateId, isEmbeddedLaunch: false })).toBe(
      `Software · ${runtime} · update ${updateId.toLowerCase()}`,
    );
  });

  it.each([
    {},
    { runtimeVersion, updateId },
    { runtimeVersion, isEmbeddedLaunch: false },
    { runtimeVersion: 'a'.repeat(12), isEmbeddedLaunch: true },
    { runtimeVersion: 'file:///private.mov', isEmbeddedLaunch: true },
    { runtimeVersion, updateId: 'ph://private', isEmbeddedLaunch: false },
  ])('never guesses an update or copies free text from incomplete release metadata', (release) => {
    expect(finishSoftware(release)).toBe('Software · unavailable');
  });
});

const sample = (overrides: Partial<FinishSample> = {}): FinishSample => ({
  durationMs: 30_000,
  scanMs: 1500,
  openMs: 10,
  priority: 'possible',
  loop: { startMs: 2057, endMs: 7057 },
  crowded: false,
  ...overrides,
});
const run = (samples: readonly FinishSample[], overrides: Partial<FinishMeasurement> = {}) =>
  summarizeFinishes({
    group: 'mixed',
    requested: samples.length,
    skipped: 0,
    status: 'complete',
    samples,
    elapsedMs: 58_300,
    ...overrides,
  });
const twenty = Array.from({ length: 20 }, () => sample());

describe('local finish review summary', () => {
  it('reports memory only for a complete batch without skips', () => {
    const memory = { startBytes: 12345678, endBytes: 12345678, highestSampleBytes: 12345678, readings: 3 };
    expect(run([sample()], { memory })).toContain('App memory (MiB)');
    expect(run([], { memory })).not.toContain('App memory');
    expect(run([sample()], { memory, requested: 2, skipped: 1 })).not.toContain('App memory');
    for (const status of ['stopped', 'cooling', 'interrupted'] as const) {
      expect(run([sample()], { memory, status })).not.toContain('App memory');
    }
  });

  it('describes the tester label, completed calls and review suggestions without exposing metadata', () => {
    const privateFields = { id: 'abc', uri: 'ph://123', error: 'IMG_8001.MOV', filmedMs: 1_750_000_000_000 };
    const summary = run(
      [
        { ...sample({ trim: { startMs: 1500, endMs: 23333 } }), ...privateFields },
        sample({ priority: 'check', crowded: true }),
        sample({ priority: 'manual', loop: undefined }),
        sample({ priority: 'replay', durationMs: 10_500, trim: { startMs: 1000, endMs: 8800 } }),
      ],
      { ...privateFields, group: 'sends' },
    );
    expect(summary.split('\n')).toEqual([
      'Finish review · complete',
      'Tester label · sends · outcomes unverified',
      '4 requested · 4 completed calls · 0 skipped · 0 unfinished',
      'Elapsed 58.3 s',
      'Completed calls only',
      'Total source length 100.5 s',
      'Review priority · 1 possible (top) · 1 check · 1 replay · 1 manual',
      'Manual means the scan finished without a finish suggestion.',
      '3 preview loops · 2 suggested trims',
      'Endings flagged for multiple people · 1',
      'Native calls · median 1500 ms · p95 1500 ms',
      'Photos opening · median 10 ms · p95 10 ms',
      'First vs last 10 needs at least 20 completed calls.',
    ]);
  });

  it('keeps zero requests and a fully skipped run free of spurious timings', () => {
    const empty = run([], { elapsedMs: 0 });
    expect(empty).toContain('0 requested · 0 completed calls · 0 skipped · 0 unfinished');
    expect(empty).toContain('Elapsed 0 s');
    const skipped = run([], { requested: 3, skipped: 3, batteryDrop: 2 });
    expect(skipped).toContain('3 requested · 0 completed calls · 3 skipped · 0 unfinished');
    for (const summary of [empty, skipped]) {
      expect(summary).not.toMatch(/median|p95|source|battery|NaN|Infinity/);
    }
  });

  it('allows one completed call and a zero opening time', () => {
    const summary = run([sample({ openMs: 0 })], { group: 'attempts' });
    expect(summary).toContain('Tester label · attempts · outcomes unverified');
    expect(summary).toContain('1 completed call ·');
    expect(summary).not.toContain('Manual means');
    expect(summary).toContain('Native calls · median 1500 ms · p95 1500 ms');
    expect(summary).toContain('Photos opening · median 0 ms · p95 0 ms');
    expect(summary).not.toContain('battery');
  });

  it('only reports known reasons in a fixed order when their counts agree with skipped videos', () => {
    const skipCounts = { unreadable: 1, 'ph://private': 45, cloud: 2 };
    const summary = run([], { requested: 3, skipped: 3, skipCounts });
    expect(summary).toContain('Skipped · Download needed × 2 · Scanner could not read video × 1');
    expect(summary).not.toContain('private');
    for (const cloud of [0, -1, 1, 1.5, Infinity, NaN]) {
      expect(run([], { requested: 3, skipped: 3, skipCounts: { ...skipCounts, cloud } })).not.toContain('Skipped ·');
    }
    expect(run([sample()], { skipCounts })).not.toContain('Skipped ·');
  });

  it('uses the average of the middle pair and nearest-rank p95 independently of Photos', () => {
    const samples = Array.from({ length: 20 }, (_, index) => sample({ scanMs: 20 - index, openMs: 2 * index }));
    const summary = run(Object.freeze(samples));
    expect(summary).toContain('Native calls · median 10.5 ms · p95 19 ms');
    expect(summary).toContain('Photos opening · median 19 ms · p95 36 ms');
  });

  it('takes a middle value for an odd number of samples', () => {
    const summary = run([sample({ scanMs: 10 }), sample({ scanMs: 200 }), sample({ scanMs: 2 })]);
    expect(summary).toContain('Native calls · median 10 ms · p95 200 ms');
  });

  it.each(['interrupted', 'cooling', 'stopped'] as const)(
    'keeps %s distinct and limits totals to completed calls',
    (status) => {
      const summary = run(twenty, { requested: 24, skipped: 1, status, batteryDrop: 1 });
      expect(summary).toContain(`Finish review · ${status}`);
      expect(summary).toContain('24 requested · 20 completed calls · 1 skipped · 3 unfinished');
      expect(summary).toContain('Completed calls only\nTotal source length 600 s');
      expect(summary).not.toMatch(/battery|first 10|last 10/i);
      expect(run(twenty, { status })).toContain(`Finish review · ${status}`);
    },
  );

  it('skips comparisons when accounting is incomplete or a clip was skipped despite finishing', () => {
    const missing = run(twenty, { requested: 21, batteryDrop: 0 });
    expect(missing).toContain('Finish review · incomplete');
    const skipped = run(twenty, { requested: 21, skipped: 1, batteryDrop: 0 });
    expect(skipped).toContain('Finish review · complete');
    const invalid = run(twenty, { requested: 19, batteryDrop: 0 });
    expect(invalid).toContain('remaining counts unavailable');
    for (const summary of [missing, skipped, invalid]) {
      expect(summary).not.toMatch(/battery|first 10|last 10/i);
    }
  });

  it('compares total native time per source minute in the first and last ten, excluding the middle', () => {
    const first = Array.from({ length: 10 }, (_, index) => sample({ durationMs: index < 5 ? 20_000 : 40_000 }));
    const last = first.toReversed().map(({ durationMs }) => sample({ durationMs: durationMs * 1.25, scanMs: 3750 }));
    const summary = run([...first, sample({ durationMs: 999_000, scanMs: 60_000 }), ...last]);
    expect(summary).toContain('Native ms per source minute · first 10 3000 · last 10 6000');
    expect(summary).toContain('Sorted source lengths match within 25%. Content and formats can differ.');
    expect(run(twenty)).toContain('first 10 3000 · last 10 3000');
    expect(run(twenty.slice(1))).not.toContain('ms per source minute');
  });

  it('hides a comparison if one sorted duration pair is more than 25% apart in either direction', () => {
    const outlier = sample({ durationMs: 37_501 });
    for (const samples of [
      [outlier, ...twenty.slice(1)],
      [...twenty.slice(1), outlier],
    ]) {
      const summary = run(samples);
      expect(summary).toContain('Sorted source lengths differ by over 25%');
      expect(summary).not.toContain('ms per source minute');
    }
  });

  it('omits invalid timing aggregates and unusable battery changes', () => {
    const invalid = sample({ durationMs: 0, scanMs: NaN, openMs: -1 });
    const summary = run([invalid, ...twenty], { elapsedMs: Infinity, batteryDrop: 101 });
    expect(summary).not.toMatch(/NaN|Infinity|battery|median|p95|Elapsed|source/);
    expect(run(twenty, { batteryDrop: NaN })).not.toContain('battery');
  });

  it('reports unplugged whole-phone change in percentage points, including no change and a rising estimate', () => {
    expect(run(twenty, { batteryDrop: 1 })).toContain('Unplugged phone battery · down 1 percentage point\n');
    expect(run(twenty, { batteryDrop: 2.00001 })).toContain('down 2 percentage points');
    expect(run(twenty, { batteryDrop: 0 })).toContain('Unplugged phone battery · no measurable change');
    expect(run(twenty, { batteryDrop: -1 })).toContain('Unplugged phone battery · up 1 percentage point');
  });
});
