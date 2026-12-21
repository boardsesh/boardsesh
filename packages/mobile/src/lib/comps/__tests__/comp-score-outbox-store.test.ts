import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({ uuid: 0, request: vi.fn() }));

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));
vi.mock('expo-crypto', () => ({
  randomUUID: () => {
    harness.uuid += 1;
    return `uuid-${harness.uuid}`;
  },
}));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: harness.request }) }));

import {
  classifyCompScoreError,
  compScoreOutbox,
  compTapsWaitingCount,
  makeCompTap,
  resetCompOutboxStorageForTests,
} from '../comp-score-outbox-store';

/** The MMKV calls the store uses, on a Map. */
function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getString: (key: string) => values.get(key),
    set: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

const graphqlError = (code: string) => ({
  response: { status: 200, errors: [{ message: code, extensions: { code } }] },
});

describe('classifyCompScoreError', () => {
  it('holds the taps when the server says no to the request itself', () => {
    expect(classifyCompScoreError(graphqlError('NOT_FOUND'))).toBe('refused');
    expect(classifyCompScoreError(graphqlError('FEATURE_DISABLED'))).toBe('refused');
    // The comp was cancelled.
    expect(classifyCompScoreError(graphqlError('CONFLICT'))).toBe('refused');
    expect(classifyCompScoreError(graphqlError('BAD_USER_INPUT'))).toBe('refused');
  });

  it('retries the network, a server that is down, and a rate limit', () => {
    expect(classifyCompScoreError(new TypeError('Network request failed'))).toBe('retry');
    expect(classifyCompScoreError({ response: { status: 503 } })).toBe('retry');
    expect(classifyCompScoreError(graphqlError('TOO_MANY_REQUESTS'))).toBe('retry');
  });
});

describe('makeCompTap', () => {
  it('gives every tap its own id and leaves unused fields null', () => {
    const fall = makeCompTap({ compUuid: 'c', categoryUuid: 'k', kind: 'fall', entrantUuid: 'sam', rungUuid: 'r1' });
    const undo = makeCompTap({ compUuid: 'c', categoryUuid: 'k', kind: 'void', targetEventId: fall.id });
    expect(fall.id).not.toBe(undo.id);
    expect(undo).toMatchObject({ entrantUuid: null, rungUuid: null, targetEventId: fall.id, firstSentAt: null });
  });
});

describe('the app outbox', () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
    resetCompOutboxStorageForTests(storage);
    // Every send stays unanswered: the taps wait.
    harness.request.mockImplementation(() => new Promise(() => {}));
  });
  afterEach(() => {
    compScoreOutbox.setOwner(null);
    harness.request.mockReset();
  });

  it('keeps no tap without an account', () => {
    compScoreOutbox.setOwner(null);
    expect(compScoreOutbox.enqueue(makeCompTap({ compUuid: 'c', categoryUuid: 'k', kind: 'fall' }))).toBe(false);
    expect(compTapsWaitingCount()).toBe(0);
  });

  it('saves a tap under its account before sending, and keeps it through sign-out', () => {
    compScoreOutbox.setOwner('judge-1');
    const tap = makeCompTap({ compUuid: 'c', categoryUuid: 'k', kind: 'top', entrantUuid: 'sam', rungUuid: 'r1' });
    expect(compScoreOutbox.enqueue(tap)).toBe(true);
    expect(storage.values.get('outbox:judge-1')).toContain(tap.id);
    expect(harness.request).toHaveBeenCalledTimes(1);
    expect(compTapsWaitingCount()).toBe(1);

    compScoreOutbox.setOwner(null);
    expect(compTapsWaitingCount()).toBe(0);
    compScoreOutbox.setOwner('judge-2');
    expect(compTapsWaitingCount()).toBe(0);
    compScoreOutbox.setOwner('judge-1');
    expect(compTapsWaitingCount()).toBe(1);
    expect(compScoreOutbox.getState().waiting[0].id).toBe(tap.id);
  });
});
