import * as Battery from 'expo-battery';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { videoIntake } from '../../../modules/video-intake/src';
import {
  isSameVersion,
  videoLibrary,
  type LinkedVideo,
  type OpenVideo,
  type VideoLibrary,
  type VideoLink,
} from '../../../modules/video-intake/src/library';
import { finishDurationMs, photosScanIssue, type ReadDevice, withEndingReservation } from '../attempts/read-ending';
import { needPhone } from '../attempts/scan-rests';
import { finishDecision } from './finish-accuracy';
import { watchFinishMemory } from './finish-memory';
import { countSkip, type FinishSkip, type SkipCounts } from './finish-skips';
import type { FinishGroup, FinishMeasurement, FinishSample } from './finish-summary';

const holder = 'finish-timings';
const limit = 50;

export function canMeasureFinishes() {
  return !!(
    videoLibrary &&
    videoIntake &&
    attemptStorage?.reserveEnding &&
    attemptStorage.cancelEnding &&
    attemptStorage.reviewOpenEnding
  );
}

// This test never reuses the linked-video tester's saved list.
export type FinishBatch = {
  requested: number;
  videos: Pick<LinkedVideo, 'link' | 'version'>[];
  skipCounts?: SkipCounts;
};

// Android persists grants by holder. Queue releases behind in-flight links, also when leaving the
// screen during a pick. A subsequent screen's pick waits for the old holder to give back its grants.
let grants = Promise.resolve();

export function retainFinishLinks(batch?: FinishBatch) {
  const keep = new Set(batch?.videos.map(({ link }) => link));
  grants = grants
    .then(async () => {
      if (!videoLibrary) {
        return;
      }
      const unused = (await videoLibrary.held(holder)).filter((link) => !keep.has(link));
      if (unused.length) {
        await videoLibrary.forget(holder, unused);
      }
    })
    .catch(() => {
      // The next visit also cleans up links left by an interrupted test.
    });
  return grants;
}

export async function pickFinishBatch(signal: AbortSignal): Promise<FinishBatch | 'access' | null> {
  if (!videoLibrary || !videoIntake || signal.aborted) {
    return null;
  }
  let access = await videoLibrary.access();
  if (access === 'unasked' && !signal.aborted) {
    // Never turn a permission grant into a selection. Only the subsequent picker defines this batch.
    access = (await videoLibrary.ask({ readChosen: false })).access;
  }
  if (access !== 'all' && access !== 'limited') {
    return 'access';
  }
  if (signal.aborted) {
    return null;
  }
  const pick = await videoIntake.pick({ owner: holder, limit });
  if (!pick) {
    return null;
  }
  try {
    const requested = pick.items.length;
    if (signal.aborted || !requested || requested > limit) {
      return null;
    }
    const library = videoLibrary;
    const linking = grants.then(() => (signal.aborted ? [] : library.link(pick.job, holder)));
    grants = linking.then(
      () => undefined,
      () => undefined,
    );
    const linked = await linking;
    const videos: FinishBatch['videos'] = [];
    const skipCounts: SkipCounts = {};
    const taken = new Set<VideoLink>();
    // Keep the order of the picker even when Photos could not link every item.
    for (const item of pick.items) {
      const entry = linked.find(({ index }) => index === item.index);
      if (!entry || !('video' in entry)) {
        const reason = entry?.reason;
        countSkip(skipCounts, reason === 'access' || reason === 'cloud' ? reason : 'unlinked');
        continue;
      }
      const { link, version } = entry.video;
      if (taken.has(link)) {
        countSkip(skipCounts, 'duplicate');
        continue;
      }
      if (!Number.isSafeInteger(version.durationMs) || version.durationMs <= 0) {
        countSkip(skipCounts, 'duration');
        continue;
      }
      if (version.edited && version.editedAtMs === null) {
        countSkip(skipCounts, 'edit');
        continue;
      }
      taken.add(link);
      videos.push({ link, version });
    }
    return signal.aborted ? null : { requested, videos, skipCounts };
  } finally {
    // This only releases the picker's own job.
    await videoIntake.release(pick.job);
  }
}

type Reading = FinishSample | { skipped: FinishSkip } | 'stopped' | 'interrupted' | 'cooling';

async function versionIssue(library: VideoLibrary, { link, version }: FinishBatch['videos'][number]) {
  const [found] = await library.look([link]).catch(() => []);
  if (found?.state === 'gone' || found?.state === 'access') {
    return 'access';
  }
  if (
    found?.state !== 'here' ||
    found.video.link !== link ||
    !isSameVersion(version, found.video.version) ||
    version.editedAtMs !== found.video.version.editedAtMs
  ) {
    return 'verification';
  }
  return undefined;
}

async function timeVideo(
  library: VideoLibrary,
  video: FinishBatch['videos'][number],
  signal: AbortSignal,
): Promise<Reading> {
  const { link } = video;
  const before = await versionIssue(library, video);
  if (before) {
    return { skipped: before };
  }
  if (signal.aborted) {
    return 'stopped';
  }
  if (attemptStorage?.endingNeedsCooling?.()) {
    return 'cooling';
  }
  const start = performance.now();
  const opening = library.open(link, { network: false });
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      opening.release();
    }
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    let movie: OpenVideo;
    try {
      movie = await opening.opened;
    } catch (error) {
      return signal.aborted ? 'stopped' : { skipped: photosScanIssue(error) ?? 'open' };
    }
    const openMs = performance.now() - start;
    // Android may still be opening the provider with this handle. Vision must retain its asset until it stops.
    if (!movie.scanHandle) {
      signal.removeEventListener('abort', release);
    }
    if (signal.aborted) {
      return 'stopped';
    }
    const durationMs = finishDurationMs(video.version.durationMs, movie);
    if (durationMs === undefined) {
      return { skipped: 'duration' };
    }
    // Count the seconds of the normal-speed version for a verified slow-motion edit.
    const version = movie.slowMotionDurationMs === video.version.durationMs ? movie : video.version;
    const scanStart = performance.now();
    let device: ReadDevice | undefined;
    const raw = await withEndingReservation(
      signal,
      (token) => attemptStorage!.reviewOpenEnding!(token, movie.scanHandle ?? movie.uri),
      (side) => {
        if (!side.movedAway) {
          device = side.device;
        }
      },
    );
    const scanMs = performance.now() - scanStart;
    if (signal.aborted) {
      return 'stopped';
    }
    // The optional trim pass may quietly stop when the phone gets too hot.
    if (raw?.cooling || attemptStorage?.endingNeedsCooling?.()) {
      return 'cooling';
    }
    if (!raw || raw.unavailable) {
      return 'interrupted';
    }
    if (raw.unreadable) {
      return { skipped: 'unreadable' };
    }
    release();
    const after = await versionIssue(library, video);
    if (after) {
      return { skipped: after };
    }
    return {
      durationMs: version.durationMs,
      scanMs,
      openMs,
      ...finishDecision(raw, durationMs, movie.durationMs, device),
    };
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}

/** Omit the estimate if the charger was connected, state was unknown or battery monitoring failed. */
async function unpluggedLevel() {
  try {
    const { batteryLevel, batteryState } = await Battery.getPowerStateAsync();
    if (batteryState === Battery.BatteryState.UNPLUGGED && batteryLevel >= 0 && batteryLevel <= 1) {
      return batteryLevel;
    }
  } catch {
    // No battery reading on some devices.
  }
  return undefined;
}

export async function measureFinishes(
  batch: FinishBatch,
  group: FinishGroup,
  signal: AbortSignal,
  onProgress: (processed: number) => void,
): Promise<FinishMeasurement> {
  const samples: FinishSample[] = [];
  const { requested, videos } = batch;
  let skipped = requested - videos.length;
  // A retry starts with just the picker's counts, never the previous scan's failures.
  const skipCounts: SkipCounts = { ...(batch.skipCounts ?? (skipped ? { unlinked: skipped } : {})) };
  let status: FinishMeasurement['status'] = 'complete';
  let stayedUnplugged = true;
  let monitor: ReturnType<typeof watchFinishMemory>;
  let listener: { remove(): void } | undefined;
  try {
    listener = Battery.addBatteryStateListener(({ batteryState }) => {
      if (batteryState !== Battery.BatteryState.UNPLUGGED) {
        stayedUnplugged = false;
      }
    });
  } catch {
    stayedUnplugged = false;
  }
  // A closed review may still be scanning. Let it resume when the tester releases the native reader.
  const releasePhone = signal.aborted ? () => {} : needPhone();
  signal.addEventListener('abort', releasePhone, { once: true });
  try {
    const before = await unpluggedLevel();
    const readMemory = attemptStorage?.readFinishMemory?.bind(attemptStorage);
    if (readMemory) {
      monitor = watchFinishMemory(signal, readMemory);
    }
    const start = performance.now();
    for (const video of videos) {
      if (signal.aborted || !videoLibrary) {
        status = signal.aborted ? 'stopped' : 'interrupted';
        break;
      }
      const reading = await timeVideo(videoLibrary, video, signal).catch(() => 'interrupted' as const);
      if (signal.aborted) {
        status = 'stopped';
        break;
      }
      if (typeof reading === 'string') {
        status = reading;
        break;
      }
      if ('skipped' in reading) {
        countSkip(skipCounts, reading.skipped);
        skipped++;
      } else {
        samples.push(reading);
      }
      onProgress(samples.length + skipped);
    }
    const elapsedMs = performance.now() - start;
    const memory = monitor?.finish();
    const after = await unpluggedLevel();
    const batteryDrop =
      stayedUnplugged && before !== undefined && after !== undefined ? Math.round((before - after) * 100) : undefined;
    return {
      group,
      requested,
      skipped,
      skipCounts,
      samples,
      elapsedMs,
      status: signal.aborted ? 'stopped' : status,
      batteryDrop,
      memory,
    };
  } finally {
    signal.removeEventListener('abort', releasePhone);
    releasePhone();
    monitor?.stop();
    listener?.remove();
  }
}
