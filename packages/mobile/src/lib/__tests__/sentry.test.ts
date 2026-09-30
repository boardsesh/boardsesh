import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import type { ComponentType } from 'react';
import type { InterruptedLiveActivityIntentDiagnostic } from '../../../modules/live-activity/src/index';
import { createDiagnosticRecorder } from '../mobile-diagnostics';

// Spy on the SDK so we can assert the disabled-build contract. Under vitest
// `__DEV__` is true (vite.config define) and no DSN is set, so `isSentryEnabled`
// is false for the whole suite — exactly the dev / no-DSN / test build path,
// which must stay a silent no-op (never construct, send, or wrap). vi.mock takes
// precedence over the vite alias stub so we can assert the spies are untouched.
vi.mock('../../../modules/mobile-diagnostics/src', () => ({ nativeMobileDiagnostics: null }));

vi.mock('@sentry/react-native', () => ({
  init: vi.fn(),
  withScope: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(() => Promise.resolve(true)),
  wrap: vi.fn((component: unknown) => component),
  setTag: vi.fn(),
}));

import * as Sentry from '@sentry/react-native';
import {
  applyBleDiagnosticsToScope,
  applyCapturedValueNormalization,
  applyChunkLoadFingerprint,
  applyErrorContextToScope,
  applyLiveActivityIntentDiagnosticToScope,
  captureEnabledLiveActivityIntentDiagnostic,
  applyOtaTagsToScope,
  captureLiveActivityIntentDiagnostic,
  captureToSentry,
  flushSentry,
  isExpoUiSheetNoHandlerRejection,
  normalizeCapturedValueForSentry,
  setOtaSentryTags,
  wrapWithSentry,
  isSentryEnabled,
  toSentryTag,
  LIVE_ACTIVITY_INTENT_INTERRUPTED_FINGERPRINT,
  MOBILE_DIAGNOSTICS_NORMALIZE_DEPTH,
} from '../sentry';

it('retains active and completed operation details through the installed SDK normalization', () => {
  // Resolve the RN SDK's actual core dependency without loading React Native in Node.
  const requireFromTest = createRequire(import.meta.url);
  const requireFromSentry = createRequire(requireFromTest.resolve('@sentry/react-native/package.json'));
  const { normalize } = requireFromSentry('@sentry/core') as {
    normalize: (input: unknown, depth: number) => unknown;
  };
  const recorder = createDiagnosticRecorder();
  recorder.initialize({ launchId: 'launch-test', nativeStartupId: 'process-test' });
  const connection = recorder.begin('ble', 'connect');
  connection.step('first-write', { mtu: 247, chunkSize: 180 });
  const auth = recorder.begin('auth', 'refresh', { parentId: connection.id });
  auth.finish('failure', { status: 401 });
  const { breadcrumbs: _breadcrumbs, ...context } = recorder.snapshot();
  const contexts = { mobile_diagnostics: context };

  expect(normalize(contexts, MOBILE_DIAGNOSTICS_NORMALIZE_DEPTH)).toEqual(contexts);
});

describe('isSentryEnabled', () => {
  it('is false in dev / test (no DSN + __DEV__)', () => {
    expect(isSentryEnabled).toBe(false);
  });
});

describe('captureToSentry (disabled build)', () => {
  it('is a no-op — never reaches the Sentry SDK', () => {
    captureToSentry(new Error('boom'), { level: 'error', tags: { source: 'react-query' } });
    expect(Sentry.withScope).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

describe('Live Activity intent diagnostic reporting', () => {
  const diagnostic = {
    schemaVersion: 1 as const,
    runId: '30fe8dab-7c3f-4ed0-ae20-291a87390001',
    processId: 'b5a82684-6a2c-4bbb-a9cc-b7bfc1df0001',
    intentKind: 'nextClimb' as const,
    appVersion: '2.0.0',
    buildNumber: '481',
    startedAtMs: 1_000,
    updatedAtMs: 3_500,
    lastStage: 'bleStarted' as const,
    reactRootMounted: true,
  } satisfies InterruptedLiveActivityIntentDiagnostic;

  it('maps to info level, a fixed fingerprint, fixed tags, and generated-id extras', () => {
    const scope = {
      setLevel: vi.fn(),
      setFingerprint: vi.fn(),
      setTag: vi.fn(),
      setExtra: vi.fn(),
    };

    applyLiveActivityIntentDiagnosticToScope(scope, diagnostic);

    expect(scope.setLevel).toHaveBeenCalledWith('info');
    expect(scope.setFingerprint).toHaveBeenCalledWith([LIVE_ACTIVITY_INTENT_INTERRUPTED_FINGERPRINT]);
    expect(scope.setTag).toHaveBeenCalledWith('source', 'live-activity-intent-diagnostics');
    expect(scope.setTag).toHaveBeenCalledWith('intent_kind', 'nextClimb');
    expect(scope.setTag).toHaveBeenCalledWith('last_stage', 'bleStarted');
    expect(scope.setTag).toHaveBeenCalledWith('react_root_mounted', 'true');
    expect(scope.setTag).not.toHaveBeenCalledWith('completion_class', expect.anything());
    expect(scope.setExtra).toHaveBeenCalledWith('run_id', diagnostic.runId);
    expect(scope.setExtra).toHaveBeenCalledWith('process_id', diagnostic.processId);
    expect(scope.setExtra).toHaveBeenCalledWith('elapsed_ms', 2_500);
  });

  it('is a no-op in disabled builds and never masquerades as an exception', () => {
    captureLiveActivityIntentDiagnostic(diagnostic);
    expect(Sentry.withScope).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('captures an enabled diagnostic as an informational Sentry message', () => {
    const scope = {
      setLevel: vi.fn(),
      setFingerprint: vi.fn(),
      setTag: vi.fn(),
      setExtra: vi.fn(),
    };
    vi.mocked(Sentry.withScope).mockImplementation((callback) => callback(scope as never));

    captureEnabledLiveActivityIntentDiagnostic(diagnostic, Sentry.withScope, Sentry.captureMessage);

    expect(Sentry.withScope).toHaveBeenCalledTimes(1);
    expect(scope.setLevel).toHaveBeenCalledWith('info');
    expect(scope.setFingerprint).toHaveBeenCalledWith([LIVE_ACTIVITY_INTENT_INTERRUPTED_FINGERPRINT]);
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Live Activity intent did not complete before its process ended',
      'info',
    );
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

describe('wrapWithSentry (disabled build)', () => {
  it('returns the component unchanged without calling Sentry.wrap', () => {
    const Component: ComponentType = () => null;
    expect(wrapWithSentry(Component)).toBe(Component);
    expect(Sentry.wrap).not.toHaveBeenCalled();
  });
});

describe('flushSentry (disabled build)', () => {
  it('resolves true without flushing the SDK', async () => {
    await expect(flushSentry()).resolves.toBe(true);
    expect(Sentry.flush).not.toHaveBeenCalled();
  });
});

describe('OTA tag setters (disabled build)', () => {
  it('setOtaSentryTags is a no-op — never reaches Sentry.setTag', () => {
    setOtaSentryTags({
      channel: 'production',
      branch: 'pr-123',
      updateId: 'abc',
      runtimeVersion: 'fp',
      isEmbeddedLaunch: false,
    });
    expect(Sentry.setTag).not.toHaveBeenCalled();
  });
});

// toSentryTag runs purely (no SDK), so it's testable regardless of enablement —
// it guards the tag coercion that keeps triage data readable in Sentry.
describe('toSentryTag', () => {
  it('passes primitives through unchanged', () => {
    expect(toSentryTag('react-query')).toBe('react-query');
    expect(toSentryTag(404)).toBe(404);
    expect(toSentryTag(true)).toBe(true);
  });

  it('JSON-serializes objects and arrays instead of "[object Object]"', () => {
    expect(toSentryTag({ status: 500 })).toBe('{"status":500}');
    expect(toSentryTag([1, 2, 3])).toBe('[1,2,3]');
  });

  it('falls back to String() for values JSON cannot serialize (circular)', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    // The point is it returns a string and does not throw — exact text is the
    // String() fallback, not a crash.
    expect(typeof toSentryTag(circular)).toBe('string');
  });
});

// captureToSentry only runs the scope mapping when isSentryEnabled (false under
// vitest, since __DEV__ is frozen true), so the mapping is extracted into this
// pure function and exercised here with a fake scope — that's where a level /
// tag / extra bug would otherwise hide behind the enablement gate.
describe('applyErrorContextToScope', () => {
  function makeScope() {
    return { setLevel: vi.fn(), setTag: vi.fn(), setExtra: vi.fn(), setFingerprint: vi.fn() };
  }

  it('sets the fingerprint when one is provided', () => {
    const scope = makeScope();
    applyErrorContextToScope(scope, { fingerprint: ['graphql-validation-failed', 'Cannot query field "x".'] });
    expect(scope.setFingerprint).toHaveBeenCalledWith(['graphql-validation-failed', 'Cannot query field "x".']);
  });

  it('sets the level when one is provided', () => {
    const scope = makeScope();
    applyErrorContextToScope(scope, { level: 'warning' });
    expect(scope.setLevel).toHaveBeenCalledWith('warning');
  });

  it('sets each tag with its coerced value (objects → JSON, not "[object Object]")', () => {
    const scope = makeScope();
    applyErrorContextToScope(scope, { tags: { source: 'react-query', response: { status: 500 } } });
    expect(scope.setTag).toHaveBeenCalledWith('source', 'react-query');
    expect(scope.setTag).toHaveBeenCalledWith('response', '{"status":500}');
  });

  it('sets each extra verbatim (no coercion)', () => {
    const scope = makeScope();
    const payload = { board: 'kilter', angle: 40 };
    applyErrorContextToScope(scope, { extra: { payload } });
    expect(scope.setExtra).toHaveBeenCalledWith('payload', payload);
  });

  it('touches nothing when there is no context', () => {
    const scope = makeScope();
    applyErrorContextToScope(scope);
    expect(scope.setLevel).not.toHaveBeenCalled();
    expect(scope.setTag).not.toHaveBeenCalled();
    expect(scope.setExtra).not.toHaveBeenCalled();
    expect(scope.setFingerprint).not.toHaveBeenCalled();
  });
});

describe('applyBleDiagnosticsToScope', () => {
  function makeScope() {
    return { setTag: vi.fn() };
  }

  it('sets each provided tag and stringifies the boolean for filter-friendliness', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, {
      chosenWriteType: 'withoutResponse',
      supportsWriteWithoutResponse: false,
      characteristicProperties: 12,
      maxWriteWithResponse: 512,
      maxWriteWithoutResponse: 185,
    });
    expect(scope.setTag).toHaveBeenCalledWith('ble_chosen_write_type', 'withoutResponse');
    expect(scope.setTag).toHaveBeenCalledWith('ble_supports_without_response', 'false'); // string, not boolean
    expect(scope.setTag).toHaveBeenCalledWith('ble_char_properties', 12);
    expect(scope.setTag).toHaveBeenCalledWith('ble_max_with_response', 512);
    expect(scope.setTag).toHaveBeenCalledWith('ble_max_without_response', 185);
  });

  it('skips fields that are undefined', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, { chosenWriteType: 'withResponse' });
    expect(scope.setTag).toHaveBeenCalledTimes(1);
    expect(scope.setTag).toHaveBeenCalledWith('ble_chosen_write_type', 'withResponse');
  });

  it('clears every BLE tag (sets undefined) when given null', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, null);
    expect(scope.setTag).toHaveBeenCalledTimes(10);
    for (const key of [
      'ble_chosen_write_type',
      'ble_supports_without_response',
      'ble_char_properties',
      'ble_max_with_response',
      'ble_max_without_response',
      'ble_connect_origin',
      'ble_relight_suppressed',
      'ble_mtu',
      'ble_chunk_size',
      'ble_supports_with_response',
    ]) {
      expect(scope.setTag).toHaveBeenCalledWith(key, undefined);
    }
  });

  // #4499 — the zombie reconnect is not reproducible on demand, so these two
  // tags are the only way to see the gate firing in the field.
  it('tags how the connection came to be and whether the re-light was suppressed', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, { connectOrigin: 'restored', implicitRelightSuppressed: true });
    expect(scope.setTag).toHaveBeenCalledWith('ble_connect_origin', 'restored');
    expect(scope.setTag).toHaveBeenCalledWith('ble_relight_suppressed', 'true');
  });

  it('treats the empty connect origin the bridge sends for an unknown link as absent', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, { connectOrigin: '', implicitRelightSuppressed: false });
    expect(scope.setTag).toHaveBeenCalledTimes(1);
    expect(scope.setTag).toHaveBeenCalledWith('ble_relight_suppressed', 'false');
  });
});

describe('applyOtaTagsToScope', () => {
  function makeScope() {
    return { setTag: vi.fn() };
  }

  it.each([true, false, null])('preserves verified canary=%s and clears unknown membership', (automaticCanary) => {
    const scope = makeScope();
    applyOtaTagsToScope(scope, { automaticCanary, canaryCheckedAt: '2026-10-14T02:00:00.000Z' });
    expect(scope.setTag).toHaveBeenCalledWith(
      'ota_automatic_canary',
      automaticCanary === null ? undefined : String(automaticCanary),
    );
    expect(scope.setTag).toHaveBeenCalledWith('ota_canary_checked_at', '2026-10-14T02:00:00.000Z');
    applyOtaTagsToScope(scope, {});
    expect(scope.setTag).toHaveBeenLastCalledWith('ota_canary_checked_at', undefined);
    expect(scope.setTag).toHaveBeenCalledWith('ota_automatic_canary', undefined);
  });

  it('sets each provided tag and stringifies the embedded boolean for filter-friendliness', () => {
    const scope = makeScope();
    applyOtaTagsToScope(scope, {
      channel: 'preview-2',
      branch: 'pr-123',
      updateId: 'abc-123',
      runtimeVersion: 'fp-9f',
      isEmbeddedLaunch: false,
    });
    expect(scope.setTag).toHaveBeenCalledWith('ota_channel', 'preview-2');
    expect(scope.setTag).toHaveBeenCalledWith('ota_branch', 'pr-123');
    expect(scope.setTag).toHaveBeenCalledWith('ota_update_id', 'abc-123');
    expect(scope.setTag).toHaveBeenCalledWith('ota_runtime_version', 'fp-9f');
    expect(scope.setTag).toHaveBeenCalledWith('ota_is_embedded', 'false'); // string, not boolean
  });

  it('clears null / undefined fields (undefined) instead of writing the string "null"', () => {
    const scope = makeScope();
    applyOtaTagsToScope(scope, { channel: null, updateId: undefined, runtimeVersion: 'fp-9f' });
    expect(scope.setTag).toHaveBeenCalledWith('ota_channel', undefined);
    expect(scope.setTag).toHaveBeenCalledWith('ota_branch', undefined);
    expect(scope.setTag).toHaveBeenCalledWith('ota_update_id', undefined);
    expect(scope.setTag).toHaveBeenCalledWith('ota_runtime_version', 'fp-9f');
    // isEmbeddedLaunch was omitted here too, so its tag clears alongside the others.
    expect(scope.setTag).toHaveBeenCalledWith('ota_is_embedded', undefined);
  });

  it('treats an empty-string channel as absent (clears rather than writing a blank tag)', () => {
    const scope = makeScope();
    applyOtaTagsToScope(scope, { channel: '', updateId: '', runtimeVersion: 'fp-9f' });
    expect(scope.setTag).toHaveBeenCalledWith('ota_channel', undefined);
    expect(scope.setTag).toHaveBeenCalledWith('ota_update_id', undefined);
    expect(scope.setTag).toHaveBeenCalledWith('ota_runtime_version', 'fp-9f');
  });

  it('distinguishes an omitted embedded flag (cleared) from an explicit false', () => {
    const omitted = makeScope();
    applyOtaTagsToScope(omitted, {});
    expect(omitted.setTag).toHaveBeenCalledWith('ota_is_embedded', undefined);

    const explicit = makeScope();
    applyOtaTagsToScope(explicit, { isEmbeddedLaunch: false });
    expect(explicit.setTag).toHaveBeenCalledWith('ota_is_embedded', 'false');
  });
});

// normalizeCapturedValueForSentry runs purely (no SDK), so it's directly
// testable regardless of enablement — it guards the #4241 fix: a raw
// WebSocket Event/CloseEvent must never reach Sentry.captureException as an
// opaque object that renders as `<unknown>` / `Event` / `anonymous`.
describe('normalizeCapturedValueForSentry', () => {
  it('passes a real Error through unchanged with no extra', () => {
    const original = new Error('socket boom');
    const result = normalizeCapturedValueForSentry(original);
    expect(result.error).toBe(original);
    expect(result.extra).toBeUndefined();
  });

  it('rewraps a CloseEvent-shaped object, surfaces code/reason/wasClean/readyState, and strips the query string from the target URL', () => {
    const result = normalizeCapturedValueForSentry({
      type: 'close',
      code: 1001,
      reason: 'Stream end encountered',
      wasClean: false,
      target: { readyState: 3, url: 'wss://api.example.com/graphql?token=SECRET' },
    });
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error.message).toContain('close');
    expect(result.error.message).toContain('1001');
    expect(result.extra).toEqual({
      type: 'close',
      code: 1001,
      reason: 'Stream end encountered',
      wasClean: false,
      readyState: 3,
      url: 'wss://api.example.com/graphql',
    });
  });

  it('rewraps a bare Event with no code/reason into just a type extra', () => {
    const result = normalizeCapturedValueForSentry({ type: 'error' });
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error.message).toContain('error');
    expect(result.extra).toEqual({ type: 'error' });
  });

  it('falls back to String(value) for a non-object, non-Error value', () => {
    const stringResult = normalizeCapturedValueForSentry('connection reset');
    expect(stringResult.error).toBeInstanceOf(Error);
    expect(stringResult.error.message).toBe('connection reset');
    expect(stringResult.extra).toBeUndefined();

    const numberResult = normalizeCapturedValueForSentry(42);
    expect(numberResult.error.message).toBe('42');
  });

  it('falls back to String(value) for a plain object with no `type` field', () => {
    const result = normalizeCapturedValueForSentry({ status: 500 });
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error.message).toBe('[object Object]');
    expect(result.extra).toBeUndefined();
  });

  it('drops a malformed target URL instead of throwing', () => {
    const result = normalizeCapturedValueForSentry({
      type: 'close',
      code: 1006,
      target: { readyState: 3, url: 'not a url' },
    });
    expect(result.extra).toEqual({ type: 'close', code: 1006, readyState: 3 });
  });
});

// The beforeSend drop only runs on real builds (isSentryEnabled), so the match logic
// lives in this pure predicate and is exercised here against the real captured event
// shape — that's where a too-broad or too-narrow filter would otherwise hide behind the
// enablement gate.
describe('isExpoUiSheetNoHandlerRejection', () => {
  it('drops the real two-value event (outer "has been rejected" + native cause)', () => {
    const event = {
      exception: {
        values: [
          { value: "Call to function 'ModalBottomSheetView.partialExpand' has been rejected." },
          { value: "No handler registered for AsyncFunction 'partialExpand' on view 'ModalBottomSheetView'" },
        ],
      },
    };
    expect(isExpoUiSheetNoHandlerRejection(event)).toBe(true);
  });

  it('drops when only the hint.originalException carries the signature', () => {
    const event = { exception: { values: [{ value: 'Unhandled promise rejection' }] } };
    const originalException = new Error("Call to function 'ModalBottomSheetView.partialExpand' has been rejected.");
    expect(isExpoUiSheetNoHandlerRejection(event, originalException)).toBe(true);
  });

  it('also drops the expand() variant (same mechanism)', () => {
    const event = {
      exception: {
        values: [{ value: "No handler registered for AsyncFunction 'expand' on view 'ModalBottomSheetView'" }],
      },
    };
    expect(isExpoUiSheetNoHandlerRejection(event)).toBe(true);
  });

  it('keeps an unrelated rejection', () => {
    const event = { exception: { values: [{ value: 'TypeError: undefined is not a function' }] } };
    expect(isExpoUiSheetNoHandlerRejection(event)).toBe(false);
  });

  it('keeps a no-handler error on a different native view', () => {
    const event = {
      exception: {
        values: [{ value: "No handler registered for AsyncFunction 'partialExpand' on view 'SomeOtherView'" }],
      },
    };
    expect(isExpoUiSheetNoHandlerRejection(event)).toBe(false);
  });

  it('keeps a message that merely mentions the word partialExpand (not the view + handler phrasing)', () => {
    const event = { exception: { values: [{ value: 'partialExpand is not a great API name' }] } };
    expect(isExpoUiSheetNoHandlerRejection(event)).toBe(false);
  });

  it('keeps events with no exception payload', () => {
    expect(isExpoUiSheetNoHandlerRejection({})).toBe(false);
    expect(isExpoUiSheetNoHandlerRejection({ exception: { values: [] } })).toBe(false);
    expect(isExpoUiSheetNoHandlerRejection({}, 'not an Error instance')).toBe(false);
  });
});

describe('applyChunkLoadFingerprint (#5611)', () => {
  const chunkEvent = () => ({
    exception: {
      values: [
        { type: 'AsyncRequireError', value: 'Loading module https://app.boardsesh.com/x/_layout-abc.js failed.' },
      ],
    },
  });

  it('groups an unhandled chunk failure by mechanism, not by hashed filename', () => {
    expect(applyChunkLoadFingerprint(chunkEvent()).fingerprint).toEqual(['chunk-load-error', 'unknown']);
  });

  it('matches on the original exception when the event type was lost', () => {
    const asyncRequireError = Object.assign(new Error('Loading module x failed.'), { name: 'AsyncRequireError' });
    expect(applyChunkLoadFingerprint({}, asyncRequireError).fingerprint).toEqual(['chunk-load-error', 'unknown']);
  });

  it('keeps the cause the error boundary already fingerprinted', () => {
    const event = { ...chunkEvent(), fingerprint: ['chunk-load-error', 'stale-deploy'] };
    expect(applyChunkLoadFingerprint(event).fingerprint).toEqual(['chunk-load-error', 'stale-deploy']);
  });

  it('leaves every other error alone', () => {
    const event = { exception: { values: [{ type: 'TypeError', value: 'boom' }] }, fingerprint: ['custom'] };
    expect(applyChunkLoadFingerprint(event).fingerprint).toEqual(['custom']);
    expect(applyChunkLoadFingerprint({ exception: { values: [{ type: 'Error' }] } }).fingerprint).toBeUndefined();
  });
});

describe('applyCapturedValueNormalization', () => {
  it('surfaces the close code of a raw close event rejected through onunhandledrejection', () => {
    const event = { exception: { values: [{ value: 'Event `Event` (type=close) captured as promise rejection' }] } };
    const closeEvent = { type: 'close', code: 1000, reason: 'Server shutting down', wasClean: true };
    const result = applyCapturedValueNormalization(event, closeEvent) as typeof event & {
      extra?: Record<string, unknown>;
    };
    expect(result.extra).toMatchObject({ code: 1000, reason: 'Server shutting down', wasClean: true });
    expect(result.exception.values[0].value).toBe('WebSocket close (code 1000)');
  });

  it('leaves a non-close object with a type key untouched', () => {
    const event = { exception: { values: [{ value: 'orig' }] } };
    const result = applyCapturedValueNormalization(event, { type: 'click' });
    expect(result).toEqual({ exception: { values: [{ value: 'orig' }] } });
  });

  it('leaves an event whose original exception is a real Error untouched', () => {
    const event = { exception: { values: [{ value: 'boom' }] } };
    const result = applyCapturedValueNormalization(event, new Error('boom'));
    expect(result).toEqual({ exception: { values: [{ value: 'boom' }] } });
  });
});
