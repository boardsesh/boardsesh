import { describe, expect, it } from 'vitest';
import { evaluateOfflineBulkValidation, OFFLINE_BULK_TARGETS } from '../offline-bulk-validation';
import { fixture } from './offline-validation-fixture';

function capture(intervalSeconds = 1, offsetSeconds = 0) {
  const origin = Date.parse('2027-01-02T00:00:00Z');
  const sample = (index: number, counter: number) => ({
    at: new Date(origin + (offsetSeconds + index * intervalSeconds) * 1000).toISOString(),
    databaseBytes: 100,
    walBytes: 10,
    shmBytes: 5,
    artifactBytes: 0,
    photoBytes: 20,
    cellularCounterBytes: counter,
  });
  const samples = [
    sample(0, 10_000),
    { ...sample(1, 11_000), artifactBytes: 700 },
    { ...sample(2, 13_000), databaseBytes: 500, walBytes: 250 },
    { ...sample(3, 13_000), databaseBytes: 600 },
  ];
  return {
    baselineAt: samples[0].at,
    settledAt: samples[3].at,
    continuous: true,
    maxIntervalMs: intervalSeconds * 1000,
    samples,
  };
}

function report(raw: unknown, overrides: Record<string, unknown> = {}, input = fixture()) {
  const [first, ...rest] = input.devices;
  const captured = {
    batchId: first.batchId,
    releaseId: first.releaseId,
    trigger: first.trigger,
    requestedScopeCount: first.requestedScopeCount,
    completedScopeCount: first.completedScopeCount,
    offlineAvailableAfterRelaunch: first.offlineAvailableAfterRelaunch,
    heavyKilter: first.heavyKilter,
    foreground: first.foreground,
    background: first.background,
    relaunch: first.relaunch,
    cellular: first.cellular,
    freshDownload: first.freshDownload,
    includesRetries: first.includesRetries,
    evidence: first.evidence,
    capture: raw,
    ...overrides,
  };
  return evaluateOfflineBulkValidation({ ...input, devices: [captured, ...rest] });
}

describe('native device captures for automatic offline downloads', () => {
  it('measures simultaneous storage totals and cumulative traffic without exporting samples', () => {
    const result = report(capture());
    expect(result.decision).toBe('GO');
    expect(result.devices[0]).toMatchObject({
      retainedBytes: 635,
      peakBytes: 835,
      peakSampleIntervalMs: 1000,
      peakCoverage: 'complete',
      cellularBytes: 3000,
      includesAllStorage: true,
    });
    expect(JSON.stringify(result)).not.toContain('cellularCounterBytes');
  });

  it('holds when photos account for all settled storage despite a successful offline check', () => {
    const recording = capture();
    recording.samples[3] = { ...recording.samples[3], databaseBytes: 0, walBytes: 0, shmBytes: 0 };
    const result = report(recording);
    expect(result.decision).toBe('HOLD');
    expect(result.devices[0]).toMatchObject({ includesAllStorage: false, peakCoverage: 'incomplete' });
    expect(result.blockers).toContainEqual(expect.stringContaining('no database or WAL bytes'));
  });

  it.each([
    { databaseBytes: 600, walBytes: 0 },
    { databaseBytes: 0, walBytes: 600 },
  ])('allows an empty baseline and settled storage of %o', (settled) => {
    const recording = capture();
    recording.samples[0] = { ...recording.samples[0], databaseBytes: 0, walBytes: 0, shmBytes: 0, photoBytes: 0 };
    recording.samples[3] = { ...recording.samples[3], ...settled, shmBytes: 0 };
    expect(report(recording).decision).toBe('GO');
  });

  const matchedBatch = { batchId: 'ios-automatic-batch-0' };

  it('accepts a recording spanning exactly the known transfer without publishing timestamps', () => {
    const recording = capture(20, 60);
    const result = report(recording, matchedBatch);
    expect(result.decision).toBe('GO');
    for (const sample of recording.samples) {
      expect(JSON.stringify(result)).not.toContain(sample.at);
    }
  });

  it.each([
    ['ends before the transfer', capture()],
    ['starts late', capture(20, 61)],
    ['ends early', capture(20, 59)],
  ] as const)('holds when a matching recording %s', (_, recording) => {
    const result = report(recording, matchedBatch);
    expect(result.decision).toBe('HOLD');
    expect(result.devices[0]).toMatchObject({ peakCoverage: 'incomplete', cellularBytes: null, retainedBytes: null });
    expect(result.blockers).toContainEqual(expect.stringContaining('capture misses'));
    for (const sample of recording.samples) {
      expect(JSON.stringify(result)).not.toContain(sample.at);
    }
  });

  it('checks cancellation on the second scope even if the first scope completed during recording', () => {
    const input = fixture();
    const [, second] = input.requests.filter((request) => request.batchId === matchedBatch.batchId);
    delete second.completedAt;
    delete second.completedReleaseId;
    second.outcome = 'cancelled';
    second.cancelledAt = '2027-01-02T00:02:01Z';
    const result = report(capture(20, 60), matchedBatch, input);
    expect(result.blockers).toContainEqual(expect.stringContaining('capture misses'));
  });

  it.each(['cancelled', 'missing'])(
    'holds on a cancellation contradicting full completion with %s outcome',
    (outcome) => {
      const input = fixture();
      const [first] = input.requests.filter((request) => request.batchId === matchedBatch.batchId);
      delete first.completedAt;
      delete first.completedReleaseId;
      if (outcome === 'missing') {
        delete first.outcome;
      } else {
        first.outcome = 'cancelled';
      }
      first.cancelledAt = '2027-01-02T00:01:30Z';
      const result = report(capture(20, 60), matchedBatch, input);
      expect(result.decision).toBe('HOLD');
      expect(result.blockers).toContainEqual(expect.stringContaining('cancelled scope'));
    },
  );

  it.each([
    { batchId: 'android-automatic-batch-0' },
    { trigger: 'adopt-auto' },
    { requestedScopeCount: 3, completedScopeCount: 3 },
  ])('holds when a matching recording conflicts with request attribution %o', (overrides) => {
    const result = report(capture(60), { ...matchedBatch, ...overrides });
    expect(result.decision).toBe('HOLD');
    expect(result.blockers).toContainEqual(expect.stringContaining('capture disagrees'));
  });

  it('keeps legacy summaries usable when a production request shares their batch ID', () => {
    const input = fixture();
    input.devices[0].batchId = matchedBatch.batchId;
    expect(evaluateOfflineBulkValidation(input).decision).toBe('GO');
  });

  it('counts the failed transfer and the retry against the existing cellular limit', () => {
    const recording = capture();
    recording.samples[2].cellularCounterBytes = OFFLINE_BULK_TARGETS.cellularBytes + 10_000;
    recording.samples[3].cellularCounterBytes = recording.samples[2].cellularCounterBytes + 1;
    const result = report(recording);
    expect(result.decision).toBe('HOLD');
    expect(result.blockers).toContainEqual(expect.stringContaining('500 MiB'));
  });

  it.each(['baseline', 'gap', 'settled', 'suspension', 'empty'] as const)(
    'holds when the %s reading or coverage is missing',
    (reason) => {
      const recording = capture();
      if (reason === 'baseline') {
        recording.samples.shift();
      }
      if (reason === 'gap') {
        recording.samples.splice(1, 1);
      }
      if (reason === 'settled') {
        recording.samples.pop();
      }
      if (reason === 'suspension') {
        recording.continuous = false;
      }
      if (reason === 'empty') {
        recording.samples = [];
      }
      const result = report(recording);
      expect(result.decision).toBe('HOLD');
      expect(result.devices[0].peakCoverage).toBe('incomplete');
      if (reason === 'settled') {
        expect(result.devices[0].retainedBytes).toBeNull();
      }
    },
  );

  it.each(['walBytes', 'shmBytes', 'databaseBytes', 'photoBytes', 'artifactBytes'] as const)(
    'keeps missing %s unknown, even if the other totals are small',
    (field) => {
      const recording = capture();
      const samples = recording.samples.map((sample, index) => (index === 1 ? { ...sample, [field]: null } : sample));
      const result = report({ ...recording, samples });
      expect(result.decision).toBe('HOLD');
      expect(result.devices[0].includesAllStorage).toBe(false);
    },
  );

  it('holds if the counter resets mid-run even when the last number looks plausible', () => {
    const recording = capture();
    recording.samples[1].cellularCounterBytes = 0;
    const result = report(recording);
    expect(result.devices[0].cellularBytes).toBeNull();
    expect(result.decision).toBe('HOLD');
  });

  it('rejects contradictory totals, incorrect cellular flags and duplicate timestamps', () => {
    const recording = capture();
    expect(() => report(recording, { peakBytes: 0 })).toThrow('never both');
    expect(() => report(recording, { cellular: false })).toThrow('non-cellular');
    recording.samples[1].at = recording.samples[0].at;
    expect(() => report(recording)).toThrow('increasing timestamps');
  });

  it('requires a sample during the run and excludes measurements after the decision date', () => {
    const recording = capture();
    const endpoints = [recording.samples[0], recording.samples[3]];
    expect(report({ ...recording, samples: endpoints, maxIntervalMs: 3000 }).decision).toBe('HOLD');
    expect(() => report({ ...recording, settledAt: '2027-01-11T00:00:00Z' })).toThrow('observation cutoff');
  });

  it('checks known counter increases even across unreadable samples on a Wi-Fi run', () => {
    const recording = capture();
    const samples = recording.samples.map((sample) => ({ ...sample, cellularCounterBytes: null }));
    expect(report({ ...recording, samples }, { cellular: false }).decision).toBe('GO');
    const partial = [recording.samples[0], samples[1], recording.samples[2], samples[3]];
    expect(() => report({ ...recording, samples: partial }, { cellular: false })).toThrow('non-cellular');
    const input = fixture();
    input.devices[0].cellular = false;
    expect(() => evaluateOfflineBulkValidation(input)).toThrow('non-cellular');
  });

  it('rejects unrecognised fields, impossible dates, unsafe sums and negative counters', () => {
    const recording = capture();
    expect(() => report({ ...recording, account: 'not permitted' })).toThrow('unexpected field');
    expect(() => report({ ...recording, settledAt: '2027-02-30T00:00:03Z' })).toThrow('invalid calendar');
    recording.samples[1].databaseBytes = Number.MAX_SAFE_INTEGER;
    expect(() => report(recording)).toThrow('totalBytes');
    recording.samples[1].databaseBytes = 5;
    recording.samples[1].cellularCounterBytes = -1;
    expect(() => report(recording)).toThrow('cellularCounterBytes');
  });
});
