import type { VideoTrim } from '@boardsesh/video-edit';
import type { ReleaseContextInput } from '@boardsesh/shared-schema';
import type { ReadDevice } from '../attempts/read-ending';
import { describeFinishMemory, type FinishMemory } from './finish-memory';
import { describeSkips, type SkipCounts } from './finish-skips';

/** A single native build can run different review logic. Only copy the public
 * runtime and bundle identity, never a branch name, manifest or install ID. */
export function finishSoftware({ runtimeVersion, isEmbeddedLaunch, updateId }: ReleaseContextInput): string {
  const unknown = 'Software · unavailable';
  if (!runtimeVersion || !/^[a-f0-9]{40}$/i.test(runtimeVersion)) {
    return unknown;
  }
  const runtime = runtimeVersion.toLowerCase();
  if (isEmbeddedLaunch === true) {
    return `Software · ${runtime} · embedded`;
  }
  if (isEmbeddedLaunch !== false || !updateId || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(updateId)) {
    return unknown;
  }
  return `Software · ${runtime} · update ${updateId.toLowerCase()}`;
}

export type FinishSample = {
  durationMs: number;
  scanMs: number;
  openMs: number;
  priority: 'possible' | 'check' | 'replay' | 'manual';
  /** Retained on this screen only. The copied report counts intervals without printing either boundary. */
  loop?: VideoTrim;
  trim?: VideoTrim;
  crowded: boolean;
  /** Present only when native reports its policy. Keep a score band, never a raw score or asset ID. */
  policy?: {
    device: ReadDevice;
    band: 0 | 1 | 2 | 3 | null;
    openedMs: number;
    askOnAttempt: boolean;
    remindOnSend: boolean;
  };
};

export type FinishGroup = 'mixed' | 'sends' | 'attempts';

export type FinishMeasurement = {
  group: FinishGroup;
  requested: number;
  skipped: number;
  skipCounts?: SkipCounts;
  /** Completed native calls in run order. */
  samples: readonly FinishSample[];
  elapsedMs: number;
  status: 'complete' | 'stopped' | 'cooling' | 'interrupted';
  /** Starting level minus final level, in percentage points, only while unplugged. */
  batteryDrop?: number;
  memory?: FinishMemory;
};

const validTime = (ms: number) => Number.isFinite(ms) && ms >= 0;
const decimal = (amount: number) => Number(amount.toFixed(1));
const total = (times: readonly number[]) => times.reduce((sum, ms) => sum + ms, 0);

function latencies(label: string, times: number[]) {
  if (!times.length || !times.every(validTime)) {
    return undefined;
  }
  times.sort((left, right) => left - right);
  const middle = Math.floor(times.length / 2);
  const median = times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2;
  const p95 = times[Math.ceil(0.95 * times.length) - 1];
  return `${label} · median ${decimal(median)} ms · p95 ${decimal(p95)} ms`;
}

const orderedLengths = (window: readonly FinishSample[]) =>
  window.map(({ durationMs }) => durationMs).sort((left, right) => left - right);

const nativeRate = (window: readonly FinishSample[]) =>
  Math.round((total(window.map(({ scanMs }) => scanMs)) * 60_000) / total(window.map(({ durationMs }) => durationMs)));

/**
 * Compare disjoint windows in run order. Match shortest to shortest, etc.
 * Each longer duration must be at most 1.25 times its counterpart. The scanner
 * samples the ending more densely, so source minutes alone can be misleading.
 */
function compareWindows(samples: readonly FinishSample[]) {
  if (samples.length < 20) {
    return 'First vs last 10 needs at least 20 completed calls.';
  }
  if (!samples.every(({ scanMs, openMs }) => validTime(scanMs) && scanMs > 0 && validTime(openMs))) {
    return 'First vs last 10 unavailable due to invalid times.';
  }
  const first = samples.slice(0, 10);
  const last = samples.slice(-10);
  const lastLengths = orderedLengths(last);
  const comparable = orderedLengths(first).every((duration, index) => {
    const other = lastLengths[index];
    return Math.max(duration, other) <= 1.25 * Math.min(duration, other);
  });
  if (!comparable) {
    return 'First vs last 10 omitted. Sorted source lengths differ by over 25%.';
  }
  return [
    `Native ms per source minute · first 10 ${nativeRate(first)} · last 10 ${nativeRate(last)}`,
    'Sorted source lengths match within 25%. Content and formats can differ.',
  ].join('\n');
}

function batteryChange(drop?: number) {
  if (drop === undefined || !Number.isFinite(drop) || Math.abs(drop) > 100) {
    return undefined;
  }
  const points = decimal(Math.abs(drop));
  if (!points) {
    return 'Unplugged phone battery · no measurable change';
  }
  return `Unplugged phone battery · ${drop > 0 ? 'down' : 'up'} ${points} percentage ${points === 1 ? 'point' : 'points'}`;
}

/** Shared by the local display and manual copy. Only fixed labels and aggregate numbers leave this function. */
export function summarizeFinishes(measurement: FinishMeasurement): string {
  const { group, requested, skipped, samples, elapsedMs, status, batteryDrop } = measurement;
  const completed = samples.length;
  const unfinished = requested - skipped - completed;
  const validCounts =
    Number.isSafeInteger(requested) && Number.isSafeInteger(skipped) && skipped >= 0 && unfinished >= 0;
  const clean = status === 'complete' && validCounts && unfinished === 0 && skipped === 0;
  const calls = `${completed} completed ${completed === 1 ? 'call' : 'calls'}`;
  const batch = group === 'sends' || group === 'attempts' ? group : 'mixed';
  const state = status === 'complete' || status === 'cooling' || status === 'stopped' ? status : 'interrupted';
  const lines = [
    `Finish review · ${state === 'complete' && (!validCounts || unfinished > 0) ? 'incomplete' : state}`,
    `Tester label · ${batch} · outcomes unverified`,
    validCounts
      ? `${requested} requested · ${calls} · ${skipped} skipped · ${unfinished} unfinished`
      : `${calls} · remaining counts unavailable`,
    validCounts ? describeSkips(skipped, measurement.skipCounts) : undefined,
    validTime(elapsedMs) ? `Elapsed ${decimal(elapsedMs / 1000)} s` : undefined,
    clean && completed > 0 ? batteryChange(batteryDrop) : undefined,
    clean && completed > 0 ? describeFinishMemory(measurement.memory) : undefined,
  ];
  if (completed) {
    const lengths = samples.map(({ durationMs }) => durationMs);
    const validLengths = lengths.every((ms) => validTime(ms) && ms > 0);
    const count = (category: FinishSample['priority']) =>
      samples.filter(({ priority }) => priority === category).length;
    const manual = count('manual');
    lines.push(
      'Completed calls only',
      validLengths ? `Total source length ${decimal(total(lengths) / 1000)} s` : undefined,
      `Review priority · ${count('possible')} possible (top) · ${count('check')} check · ${count('replay')} replay · ${manual} manual`,
      manual ? 'Manual means the scan finished without a finish suggestion.' : undefined,
      `${samples.filter(({ loop }) => loop).length} preview loops · ${samples.filter(({ trim }) => trim).length} suggested trims`,
      `Endings flagged for multiple people · ${samples.filter(({ crowded }) => crowded).length}`,
      latencies(
        'Native calls',
        samples.map(({ scanMs }) => scanMs),
      ),
      latencies(
        'Photos opening',
        samples.map(({ openMs }) => openMs),
      ),
    );
    if (clean && validLengths) {
      lines.push(compareWindows(samples));
    }
  }
  return lines.filter(Boolean).join('\n');
}
