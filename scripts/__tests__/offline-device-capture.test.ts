import { describe, expect, it } from 'vitest';
import { evaluateOfflineBulkValidation, OFFLINE_BULK_TARGETS } from '../offline-bulk-validation';
import { fixture } from './offline-validation-fixture';

function capture() {
  const sample = (second: number, counter: number) => ({
    at: `2027-01-02T00:00:0${second}Z`,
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
    maxIntervalMs: 1_000,
    samples,
  };
}

function report(raw: unknown, overrides: Record<string, unknown> = {}) {
  const input = fixture();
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
      if (reason === 'baseline') recording.samples.shift();
      if (reason === 'gap') recording.samples.splice(1, 1);
      if (reason === 'settled') recording.samples.pop();
      if (reason === 'suspension') recording.continuous = false;
      if (reason === 'empty') recording.samples = [];
      const result = report(recording);
      expect(result.decision).toBe('HOLD');
      expect(result.devices[0].peakCoverage).toBe('incomplete');
      if (reason === 'settled') expect(result.devices[0].retainedBytes).toBeNull();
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
