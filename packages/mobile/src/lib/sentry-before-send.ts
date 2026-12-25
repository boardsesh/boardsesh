import type { Breadcrumb, ErrorEvent } from '@sentry/react-native';
import { scrubPasswordRecoveryEvent } from '@boardsesh/text-redaction';
import { renamedWords, requestFingerprint, valueWithoutRequest, withoutRequest } from './graphql/without-request';
import { normalizeCapturedValueForSentry } from './sentry-normalization';

/**
 * What happens to an event and a breadcrumb between the SDK and Sentry. Errors that nobody caught arrive here
 * without having been through `error-reporting.ts`, so what must hold for every report is done here once more.
 * No SDK and no enablement gate, so all of it can be tested.
 */

// @expo/ui's Android bottom sheet fires `sheetRef.partialExpand()` / `expand()`
// fire-and-forget inside `snapToIndex` (community/bottom-sheet/BottomSheet.android.tsx).
// A store binary built against an older @expo/ui native layer never registered that
// AsyncFunction on the `ModalBottomSheetView` native view, so the call rejects
// ("No handler registered for AsyncFunction '<method>' on view 'ModalBottomSheetView'")
// and, being unawaited, surfaces as an onunhandledrejection. The op is a no-op on those
// binaries (the sheet is already at that detent).
//
// The real fix guards the call at source: `patches/@expo%2Fui@57.0.3.patch` attaches a
// `.catch` to both calls in BottomSheet.android.tsx (issue #3478), so once a binary pulls
// that OTA the rejection never fires. This filter is now belt-and-braces: it still drops
// the report from binaries running the pre-patch OTA bundle, and from the tail of old
// binaries before the next native build ships. Match the view name + method (never a bare
// `partialExpand` substring) so no unrelated error is ever dropped; cover `expand` too —
// same mechanism, even though only `partialExpand` rejects on today's fleet. See
// docs/operations/mobile-ota-updates.md: JS-only, so it keeps the same fingerprint and rides the OTA.
const EXPO_UI_SHEET_NO_HANDLER =
  /Call to function 'ModalBottomSheetView\.(?:partialExpand|expand)' has been rejected|No handler registered for AsyncFunction '(?:partialExpand|expand)' on view 'ModalBottomSheetView'/;

type SentryEventLike = { exception?: { values?: Array<{ value?: string | undefined }> } };

/**
 * Pure predicate: does this Sentry event / hint carry the benign @expo/ui Android sheet
 * "No handler registered" rejection? Exported (no enablement gate, no SDK) so it's
 * directly unit-testable, matching applyErrorContextToScope et al. Both the event's
 * `exception.values[].value` and `hint.originalException` are checked because Sentry can
 * split the JS `Error.cause` chain (the outer "has been rejected" vs the native
 * IllegalStateException cause) across those two places.
 */
export function isExpoUiSheetNoHandlerRejection(event: SentryEventLike, originalException?: unknown): boolean {
  const values = event.exception?.values ?? [];
  const fromEvent = values.map((entry) => entry.value ?? '').join('\n');
  const fromHint =
    originalException instanceof Error ? `${originalException.message}\n${originalException.stack ?? ''}` : '';
  return EXPO_UI_SHEET_NO_HANDLER.test(fromEvent) || EXPO_UI_SHEET_NO_HANDLER.test(fromHint);
}

type FingerprintableEvent = SentryEventLike & {
  fingerprint?: string[];
  exception?: { values?: Array<{ type?: string | undefined; value?: string | undefined }> };
};

const CHUNK_LOAD_FINGERPRINT_ROOT = 'chunk-load-error';

/**
 * Group every failed web chunk load by mechanism, not by the hashed chunk URL in
 * its message (#5611). Expo Router calls `loadRoute()` for every layout at
 * startup and drops the promise, so one failure can arrive twice: once from the
 * root error boundary, which already fingerprints it `['chunk-load-error',
 * <cause>]` via chunk-load-recovery, and once from the global
 * onunhandledrejection handler, which knows no cause. The second gets
 * `['chunk-load-error', 'unknown']`. Pure and ungated so it is unit-testable;
 * harmless on native, where a production bundle has no async chunks to fail.
 */
export function applyChunkLoadFingerprint<T extends FingerprintableEvent>(
  event: T,
  originalException?: unknown,
): T & { fingerprint?: string[] } {
  const exceptionType = event.exception?.values?.[0]?.type;
  const hintName =
    typeof originalException === 'object' && originalException !== null
      ? (originalException as { name?: unknown }).name
      : undefined;
  if (exceptionType !== 'AsyncRequireError' && hintName !== 'AsyncRequireError') {
    return event;
  }
  if (event.fingerprint?.[0] === CHUNK_LOAD_FINGERPRINT_ROOT) {
    return event;
  }
  event.fingerprint = [CHUNK_LOAD_FINGERPRINT_ROOT, 'unknown'];
  return event;
}

type NormalizableEvent = {
  extra?: Record<string, unknown> | undefined;
  exception?: { values?: Array<{ value?: string | undefined }> };
};

/**
 * `captureToSentry` normalizes an opaque close/error event before sending, but a
 * rejection that reaches the SDK through its global onunhandledrejection hook skips
 * that path and arrives as `Event captured as promise rejection`. Apply the same
 * normalization in `beforeSend`: when the original exception is not an `Error`, put
 * the close code/reason into `extra` and replace the exception message. It edits the event in place and is
 * ungated so it is unit-testable. Raw close events that used to group under the SDK's
 * `Event captured as promise rejection` title will regroup under the new message.
 */
export function applyCapturedValueNormalization<T extends NormalizableEvent>(event: T, originalException?: unknown): T {
  if (originalException instanceof Error) {
    return event;
  }
  // Only close-event shapes (a numeric code or a socket target). Any other object
  // with a `type` key keeps the SDK's own grouping.
  if (typeof originalException !== 'object' || originalException === null) {
    return event;
  }
  if (typeof (originalException as { code?: unknown }).code !== 'number' && !('target' in originalException)) {
    return event;
  }
  const { error, extra } = normalizeCapturedValueForSentry(originalException);
  if (!extra) {
    return event;
  }
  event.extra = { ...event.extra, ...extra };
  const firstValue = event.exception?.values?.[0];
  if (firstValue) {
    firstValue.value = error.message;
  }
  return event;
}

/** The parts of an event that can hold the words of an error, or something that was attached to it. */
const PARTS_WITH_WORDS = ['exception', 'message', 'tags', 'extra', 'contexts', 'breadcrumbs'] as const;
type EventWithWords = { fingerprint?: string[] } & { [Part in (typeof PARTS_WITH_WORDS)[number]]?: unknown };

/**
 * Takes the request of a failed request out of an event, for the errors that did not come through `reportError`: the
 * ones nobody caught, and direct calls of `captureToSentry`. Edits the event in place. Run it after everything that
 * reads the original words. An uncaught one groups like a reported one, by operation and code.
 */
export function applyRequestRemoval<T extends EventWithWords>(event: T, originalException?: unknown): T {
  const clean = withoutRequest(originalException);
  const renamed = renamedWords(originalException, clean);
  const parts: EventWithWords = event;
  for (const part of PARTS_WITH_WORDS) {
    if (parts[part] !== undefined) {
      parts[part] = valueWithoutRequest(parts[part], renamed);
    }
  }
  const requestGroup = requestFingerprint(clean);
  if (requestGroup && !event.fingerprint?.length) {
    event.fingerprint = requestGroup;
  }
  return event;
}

/** `beforeSend`: every JavaScript error on its way to Sentry. Null drops it. */
export function prepareEventForSentry(event: ErrorEvent, hint?: { originalException?: unknown }): ErrorEvent | null {
  const originalException = hint?.originalException;
  // Drop the benign @expo/ui Android sheet "No handler registered" unhandled rejection
  // (partialExpand/expand on a binary whose native layer predates the method). Scoped
  // to that exact signature so every other rejection still reports.
  if (isExpoUiSheetNoHandlerRejection(event, originalException)) {
    return null;
  }
  delete event.user;
  if (event.contexts?.device) {
    delete event.contexts.device.id;
  }
  const grouped = applyChunkLoadFingerprint(
    applyCapturedValueNormalization(event, originalException),
    originalException,
  );
  return scrubPasswordRecoveryEvent(applyRequestRemoval(grouped, originalException));
}

/**
 * `beforeBreadcrumb`: a console line keeps the error it was given, and native crash reports carry these too, which
 * never pass `beforeSend`.
 */
export function prepareBreadcrumbForSentry(breadcrumb: Breadcrumb): Breadcrumb {
  const renamed = new Map<string, string>();
  const logged: unknown = breadcrumb.data?.arguments;
  if (Array.isArray(logged)) {
    logged.forEach((one) => renamedWords(one, withoutRequest(one), renamed));
  }
  return valueWithoutRequest(breadcrumb, renamed);
}
