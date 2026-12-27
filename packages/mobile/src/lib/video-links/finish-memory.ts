import type { AttemptStorage } from '../../../modules/attempt-storage/src';

type ReadMemory = NonNullable<AttemptStorage['readFinishMemory']>;
const intervalMs = 250;
export type FinishMemory = {
  startBytes: number;
  endBytes: number;
  highestSampleBytes: number;
  readings: number;
  /** Only present if this run raised the process's lifetime peak. */
  peakBytes?: number;
};

const validBytes = (bytes: number) => Number.isSafeInteger(bytes) && bytes > 0;

function snapshot(read: ReadMemory) {
  try {
    const memory = read();
    if (memory && validBytes(memory.currentBytes)) {
      return memory;
    }
  } catch {
    // Optional measurement. A failed read can never interrupt a scan.
  }
  return null;
}

/** Keep only totals. No timer survives an aborted run, even if Photos is still opening. */
export function watchFinishMemory(signal: AbortSignal, read: ReadMemory) {
  const first = !signal.aborted && snapshot(read);
  if (!first) {
    return undefined;
  }
  let highestSampleBytes = first.currentBytes;
  let readings = 1;
  const timer = setInterval(() => {
    const sample = snapshot(read);
    if (sample) {
      highestSampleBytes = Math.max(highestSampleBytes, sample.currentBytes);
      readings++;
    }
  }, intervalMs);
  const stop = () => {
    clearInterval(timer);
    signal.removeEventListener('abort', stop);
  };
  signal.addEventListener('abort', stop, { once: true });

  return {
    stop,
    finish(): FinishMemory | undefined {
      stop();
      const last = !signal.aborted && snapshot(read);
      if (!last) {
        return undefined;
      }
      const before = first.lifetimePeakBytes;
      const after = last.lifetimePeakBytes;
      highestSampleBytes = Math.max(highestSampleBytes, last.currentBytes);
      const newPeak =
        before !== undefined &&
        validBytes(before) &&
        before >= first.currentBytes &&
        after !== undefined &&
        validBytes(after) &&
        after > before &&
        after >= highestSampleBytes;
      return {
        startBytes: first.currentBytes,
        endBytes: last.currentBytes,
        highestSampleBytes,
        readings: readings + 1,
        ...(newPeak && { peakBytes: after }),
      };
    },
  };
}

const mib = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);

/** The app, including Photos, the UI and Vision. Short spikes can fall between samples. */
export function describeFinishMemory(memory?: FinishMemory): string | undefined {
  if (!memory) {
    return undefined;
  }
  const { startBytes, endBytes, highestSampleBytes, readings, peakBytes } = memory;
  if (
    ![startBytes, endBytes, highestSampleBytes].every(validBytes) ||
    highestSampleBytes < Math.max(startBytes, endBytes) ||
    !Number.isSafeInteger(readings) ||
    readings < 2
  ) {
    return undefined;
  }
  const peak =
    peakBytes !== undefined && validBytes(peakBytes) && peakBytes >= highestSampleBytes
      ? ` · new process peak ${mib(peakBytes)}`
      : '';
  return `App memory (MiB) · start ${mib(startBytes)} · highest of ${readings} samples ${mib(highestSampleBytes)} · end ${mib(endBytes)}${peak}`;
}
