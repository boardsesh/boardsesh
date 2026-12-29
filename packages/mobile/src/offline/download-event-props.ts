// Props that `Offline Board Download Completed` and `… Failed` share, built in one
// place so the two events cannot disagree about what they mean.
import { Platform } from 'react-native';
import type { ScopeDownloadCompleteInfo, SnapshotBootstrapErrorReport } from '@boardsesh/offline-sync';
import { takeDownloadTelemetry } from './download-keep-awake-store';

/**
 * The keep-awake props a download event carries (issue #4310), read from the
 * store and reset there.
 *
 * `suspendedMs` is sent on iOS only. It is the sum of the gaps in a JS timer,
 * and on iOS a gap means the process was suspended. React Native on Android
 * stops JS timers when the activity pauses while JS keeps running, so the same
 * gap there is ordinary work: 60 progress frames 3.5 s apart would read as
 * 210 s of "suspension". Absent is the honest value off iOS.
 */
export function downloadKeepAwakeProps(scopeKey: string): { keepAwake: boolean; suspendedMs?: number } {
  const { keepAwake, suspendedMs } = takeDownloadTelemetry(scopeKey);
  return Platform.OS === 'ios' ? { keepAwake, suspendedMs } : { keepAwake };
}

type HoldTelemetry = Pick<
  SnapshotBootstrapErrorReport & ScopeDownloadCompleteInfo,
  'backgroundHeld' | 'holdExpired' | 'deferredToForeground'
>;

/** What the engine saw of a background hold. Absent, never false, so a download without one is unchanged. */
export function backgroundHoldProps({
  backgroundHeld,
  holdExpired,
  deferredToForeground,
}: HoldTelemetry): HoldTelemetry {
  return {
    ...(backgroundHeld ? { backgroundHeld } : {}),
    ...(holdExpired ? { holdExpired } : {}),
    ...(deferredToForeground ? { deferredToForeground } : {}),
  };
}
