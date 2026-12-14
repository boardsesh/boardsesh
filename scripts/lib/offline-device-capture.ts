import {
  type BulkValidationRequest,
  array,
  boolean,
  enumeration,
  integer,
  nullableInteger,
  record,
  timestamp,
} from './offline-evidence-fields';

const summaryFields = [
  'cellularBytes',
  'retainedBytes',
  'peakBytes',
  'peakSampleIntervalMs',
  'peakCoverage',
  'includesAllStorage',
] as const;
const storageFields = ['databaseBytes', 'walBytes', 'shmBytes', 'artifactBytes', 'photoBytes'] as const;

function parseSample(raw: unknown, location: string) {
  const sample = record(raw, location, ['at', ...storageFields, 'cellularCounterBytes']);
  let totalBytes: number | null = 0;
  for (const field of storageFields) {
    const bytes = nullableInteger(sample[field], `${location}.${field}`);
    if (bytes === null) {
      totalBytes = null;
    } else if (totalBytes !== null) {
      totalBytes = integer(totalBytes + bytes, `${location}.totalBytes`);
    }
  }
  return {
    at: Date.parse(timestamp(sample.at, `${location}.at`)),
    totalBytes,
    emptyDatabase: sample.databaseBytes === 0 && sample.walBytes === 0,
    counter: nullableInteger(sample.cellularCounterBytes, `${location}.cellularCounterBytes`),
  };
}

function batchConflict(
  device: Record<string, unknown>,
  requests: readonly BulkValidationRequest[],
  baselineAt: number,
  settledAt: number,
): string | null {
  for (const request of requests) {
    if (
      request.releaseId !== device.releaseId ||
      request.trigger !== device.trigger ||
      request.requestedScopeCount !== device.requestedScopeCount
    ) {
      return 'capture disagrees with the requested release, trigger or scope count.';
    }
    for (const at of [request.startedAt, request.completedAt, request.cancelledAt]) {
      if (at === undefined) {
        continue;
      }
      const eventAt = Date.parse(at);
      if (eventAt < baselineAt || eventAt > settledAt) {
        return 'capture misses a recorded start, completion or cancellation.';
      }
    }
    const cancelledBeforeCompletion =
      request.cancelledAt !== undefined &&
      (request.completedAt === undefined || Date.parse(request.cancelledAt) <= Date.parse(request.completedAt));
    if (
      (request.outcome === 'cancelled' || cancelledBeforeCompletion) &&
      device.completedScopeCount === device.requestedScopeCount
    ) {
      return 'a cancelled scope contradicts the reported completion of every scope.';
    }
  }
  return null;
}

/**
 * Device counters must span the entire batch, including retry traffic. Never
 * splice together process counters after a reset or extrapolate over a gap.
 * The capture window includes a baseline before transfer and a settled reading
 * after the last import. The operator still attests to attribution and coverage.
 */
function summarizeCapture(
  device: Record<string, unknown>,
  location: string,
  observedThrough: string,
  requests: readonly BulkValidationRequest[],
  blockers: string[],
) {
  const capture = record(device.capture, location, [
    'baselineAt',
    'settledAt',
    'maxIntervalMs',
    'continuous',
    'samples',
  ]);
  const baselineAt = Date.parse(timestamp(capture.baselineAt, `${location}.baselineAt`));
  const settledAt = Date.parse(timestamp(capture.settledAt, `${location}.settledAt`));
  const peakSampleIntervalMs = integer(capture.maxIntervalMs, `${location}.maxIntervalMs`);
  const continuous = boolean(capture.continuous, `${location}.continuous`);
  const samples = array(capture.samples, `${location}.samples`, parseSample);
  if (settledAt > Date.parse(observedThrough)) {
    throw new Error(`${location}: capture ends after observation cutoff`);
  }
  if (settledAt <= baselineAt || peakSampleIntervalMs === 0) {
    throw new Error(`${location}: expected a positive capture window and sampling interval`);
  }

  const first = samples.at(0);
  const last = samples.at(-1);
  const hasEndpoints = first?.at === baselineAt && last?.at === settledAt;
  const conflict = batchConflict(device, requests, baselineAt, settledAt);
  const label = `Device batch ${String(device.batchId)}`;
  if (conflict) {
    blockers.push(`${label}: ${conflict}`);
  }
  const missingDatabase = last?.at === settledAt && last.emptyDatabase;
  if (missingDatabase) {
    blockers.push(`${label}: settled storage has no database or WAL bytes.`);
  }
  // The baseline and final reading alone cannot show an import peak.
  let complete = continuous && hasEndpoints && samples.length > 2 && !conflict;
  let validCounter = hasEndpoints && !conflict;
  let lastKnownCounter: number | null = null;
  let includesAllStorage = samples.length > 0 && !missingDatabase;
  let peakBytes: number | null = null;
  for (const [index, sample] of samples.entries()) {
    const previous = samples[index - 1];
    if (sample.at < baselineAt || sample.at > settledAt || (previous && sample.at <= previous.at)) {
      throw new Error(`${location}.samples[${index}]: expected increasing timestamps inside the capture window`);
    }
    if (previous && sample.at - previous.at > peakSampleIntervalMs) {
      complete = false;
    }
    if (sample.counter === null) {
      validCounter = false;
    } else {
      if (lastKnownCounter !== null) {
        if (sample.counter < lastKnownCounter) {
          validCounter = false;
        }
        if (device.cellular === false && sample.counter > lastKnownCounter) {
          throw new Error(`${location}: cellular counter advanced on a non-cellular batch`);
        }
      }
      lastKnownCounter = sample.counter;
    }
    // Add the components at each instant. Summing their individual maxima
    // would count temporary disk space twice when it moves into SQLite.
    if (sample.totalBytes === null) {
      includesAllStorage = false;
    } else {
      peakBytes = Math.max(peakBytes ?? 0, sample.totalBytes);
    }
  }
  let cellularBytes: number | null = null;
  if (validCounter && first && last && first.counter !== null && last.counter !== null) {
    cellularBytes = last.counter - first.counter;
  }
  return {
    cellularBytes,
    retainedBytes: last?.at === settledAt && !conflict ? last.totalBytes : null,
    peakBytes,
    peakSampleIntervalMs,
    peakCoverage: complete && includesAllStorage ? ('complete' as const) : ('incomplete' as const),
    includesAllStorage,
  };
}

/** Accept the original aggregate format or derive it from a native recording. */
export function deviceCosts(
  device: Record<string, unknown>,
  location: string,
  observedThrough: string,
  requests: readonly BulkValidationRequest[],
  blockers: string[],
) {
  if ('capture' in device) {
    if (summaryFields.some((field) => field in device)) {
      throw new Error(`${location}: supply a capture or aggregate measurements, never both`);
    }
    return summarizeCapture(device, `${location}.capture`, observedThrough, requests, blockers);
  }
  const cellularBytes = nullableInteger(device.cellularBytes, `${location}.cellularBytes`);
  if (device.cellular === false && cellularBytes !== null && cellularBytes > 0) {
    throw new Error(`${location}: positive cellular traffic on a non-cellular batch`);
  }
  return {
    cellularBytes,
    retainedBytes: nullableInteger(device.retainedBytes, `${location}.retainedBytes`),
    peakBytes: nullableInteger(device.peakBytes, `${location}.peakBytes`),
    peakSampleIntervalMs: nullableInteger(device.peakSampleIntervalMs, `${location}.peakSampleIntervalMs`),
    peakCoverage: enumeration(
      device.peakCoverage,
      ['complete', 'incomplete', 'unknown'] as const,
      `${location}.peakCoverage`,
    ),
    includesAllStorage: boolean(device.includesAllStorage, `${location}.includesAllStorage`),
  };
}
