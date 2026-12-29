import { reportHandledError } from '../error-reporting';

/** Whoever listens to an import never decides how it ends: what they throw is reported, and the import goes on. */
export function tellSafely(tell: () => void) {
  try {
    tell();
  } catch (failure) {
    reportHandledError(failure, { tags: { source: 'video-import-listener' } });
  }
}
export const tellListeners = (listeners: ReadonlySet<() => void>) => [...listeners].forEach(tellSafely);
