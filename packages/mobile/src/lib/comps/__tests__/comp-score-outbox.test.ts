import { describe, expect, it } from 'vitest';
import {
  COMP_TAP_BATCH_LIMIT,
  HISTORY_LIMIT,
  addTap,
  applyFailure,
  applyResults,
  isCategoryBlocked,
  nextRetryAt,
  discardWaiting,
  emptyOutbox,
  markSending,
  parseOutbox,
  pinnedFor,
  retryCategory,
  retryDelayMs,
  serializeOutbox,
  takeBatch,
  waitingFor,
  type CompOutboxState,
  type CompTap,
} from '../comp-score-outbox';

type Base = { revision: number };

let nextId = 0;
function tap(overrides: Partial<CompTap> = {}): CompTap {
  nextId += 1;
  return {
    id: `tap-${nextId}`,
    compUuid: 'comp-1',
    categoryUuid: 'category-1',
    kind: 'fall',
    entrantUuid: 'sam',
    rungUuid: 'r1',
    targetEventId: null,
    tappedAt: 1_000 + nextId,
    firstSentAt: null,
    ...overrides,
  };
}

function withTaps(...taps: CompTap[]): CompOutboxState<Base> {
  return taps.reduce((state, next) => addTap(state, next), emptyOutbox<Base>());
}

describe('comp score outbox: order and dedupe', () => {
  it('keeps taps in the order they were made', () => {
    const first = tap();
    const second = tap({ kind: 'top' });
    const state = withTaps(first, second);
    expect(state.waiting.map((waiting) => waiting.id)).toEqual([first.id, second.id]);
    expect(takeBatch(state, 0)?.taps.map((waiting) => waiting.id)).toEqual([first.id, second.id]);
  });

  it('ignores a tap whose id it already holds, waiting or answered', () => {
    const first = tap();
    const state = withTaps(first);
    expect(addTap(state, first)).toBe(state);
    const answered = applyResults(markSending(state, takeBatch(state, 0)!, 5, null), 'category-1', [
      { id: first.id, accepted: true, seq: 1, reason: null },
    ]).state;
    expect(addTap(answered, first)).toBe(answered);
  });

  it('sends one category at a time, oldest first, each in tap order', () => {
    const first = tap();
    const other = tap({ categoryUuid: 'category-2' });
    const third = tap();
    const batch = takeBatch(withTaps(first, other, third), 0);
    expect(batch?.categoryUuid).toBe('category-1');
    expect(batch?.taps.map((waiting) => waiting.id)).toEqual([first.id, third.id]);
  });

  it('caps a batch at the server limit', () => {
    const taps = Array.from({ length: COMP_TAP_BATCH_LIMIT + 5 }, () => tap());
    expect(takeBatch(withTaps(...taps), 0)?.taps).toHaveLength(COMP_TAP_BATCH_LIMIT);
  });

  it('has nothing to send while a batch is in flight', () => {
    const state = withTaps(tap(), tap());
    const sending = markSending(state, takeBatch(state, 0)!, 5, null);
    expect(takeBatch(addTap(sending, tap()), 6)).toBeNull();
  });
});

describe('comp score outbox: answers', () => {
  it('moves answered taps to the history and keeps unanswered ones waiting', () => {
    const counted = tap();
    const refused = tap({ kind: 'top' });
    const unanswered = tap();
    const state = withTaps(counted, refused, unanswered);
    const sending = markSending(state, takeBatch(state, 0)!, 5, null);
    const { state: next, refused: refusedRecords } = applyResults(sending, 'category-1', [
      { id: counted.id, accepted: true, seq: 7, reason: null },
      { id: refused.id, accepted: false, seq: null, reason: 'already_topped' },
    ]);
    expect(next.waiting.map((waiting) => waiting.id)).toEqual([unanswered.id]);
    expect(next.history.map((record) => [record.id, record.outcome, record.seq, record.reason])).toEqual([
      [counted.id, 'counted', 7, null],
      [refused.id, 'refused', null, 'already_topped'],
    ]);
    expect(refusedRecords.map((record) => record.id)).toEqual([refused.id]);
    expect(next.inFlight).toBeNull();
  });

  it('pins the snapshot read before the first send and releases it once every sent tap is answered', () => {
    const first = tap();
    const state = withTaps(first);
    const sending = markSending(state, takeBatch(state, 0)!, 5, { revision: 1 });
    expect(pinnedFor(sending, 'category-1')).toEqual({ revision: 1 });
    expect(sending.waiting[0].firstSentAt).toBe(5);
    // A failed send keeps the pin: the server may have recorded the tap.
    const failed = applyFailure(sending, 'category-1', 6, 'retry');
    expect(pinnedFor(failed, 'category-1')).toEqual({ revision: 1 });
    // The retry keeps the first pin and the first send time.
    const resend = markSending(failed, takeBatch(failed, 10_000)!, 10_000, { revision: 2 });
    expect(pinnedFor(resend, 'category-1')).toEqual({ revision: 1 });
    expect(resend.waiting[0].firstSentAt).toBe(5);
    // A resend with no pin yet does not pin: a snapshot read now may hold the tap.
    const unpinned = applyFailure(markSending(state, takeBatch(state, 0)!, 5, null), 'category-1', 6, 'retry');
    expect(
      pinnedFor(markSending(unpinned, takeBatch(unpinned, 10_000)!, 10_000, { revision: 2 }), 'category-1'),
    ).toBeNull();
    const answered = applyResults(resend, 'category-1', [{ id: first.id, accepted: true, seq: 1, reason: null }]).state;
    expect(pinnedFor(answered, 'category-1')).toBeNull();
  });

  it('keeps the pin while a sent tap is still unanswered', () => {
    const first = tap();
    const second = tap();
    const state = withTaps(first, second);
    const sending = markSending(state, takeBatch(state, 0)!, 5, { revision: 1 });
    const partly = applyResults(sending, 'category-1', [{ id: first.id, accepted: true, seq: 1, reason: null }]).state;
    expect(pinnedFor(partly, 'category-1')).toEqual({ revision: 1 });
  });
});

describe('comp score outbox: retry and block', () => {
  it('waits 1 s, 2 s, 4 s ... up to 30 s', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(retryDelayMs)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it('holds a retry until it is due, then sends the same taps again', () => {
    const first = tap();
    const state = withTaps(first);
    const failedOnce = applyFailure(markSending(state, takeBatch(state, 0)!, 100, null), 'category-1', 100, 'retry');
    expect(failedOnce.retryAt['category-1']).toBe(1_100);
    expect(nextRetryAt(failedOnce)).toBe(1_100);
    expect(takeBatch(failedOnce, 1_099)).toBeNull();
    expect(takeBatch(failedOnce, 1_100)?.taps.map((waiting) => waiting.id)).toEqual([first.id]);
    const failedTwice = applyFailure(
      markSending(failedOnce, takeBatch(failedOnce, 1_100)!, 1_100, null),
      'category-1',
      1_100,
      'retry',
    );
    expect(failedTwice.retryAt['category-1']).toBe(3_100);
    const answered = applyResults(markSending(failedTwice, takeBatch(failedTwice, 3_100)!, 3_100, null), 'category-1', [
      { id: first.id, accepted: true, seq: 1, reason: null },
    ]).state;
    expect(answered.failures).toEqual({});
    expect(answered.retryAt).toEqual({});
    expect(nextRetryAt(answered)).toBeNull();
  });

  it('stops on a refused batch until the judge tries again or discards', () => {
    const first = tap();
    const state = withTaps(first);
    const blocked = applyFailure(markSending(state, takeBatch(state, 0)!, 5, null), 'category-1', 5, 'refused');
    expect(isCategoryBlocked(blocked, 'category-1')).toBe(true);
    expect(takeBatch(blocked, 1_000_000)).toBeNull();
    expect(nextRetryAt(blocked)).toBeNull();
    expect(takeBatch(retryCategory(blocked, 'category-1'), 6)?.taps).toHaveLength(1);
    const discarded = discardWaiting(blocked, 'category-1');
    expect(discarded.blocked).toEqual({});
    expect(discarded.waiting).toEqual([]);
    expect(discarded.history.map((record) => record.outcome)).toEqual(['discarded']);
  });

  it('never lets a blocked or waiting category hold up another', () => {
    const stuck = tap();
    const other = tap({ categoryUuid: 'category-2' });
    const state = withTaps(stuck, other);
    const blocked = applyFailure(markSending(state, takeBatch(state, 0)!, 5, null), 'category-1', 5, 'refused');
    expect(takeBatch(blocked, 6)?.taps.map((waiting) => waiting.id)).toEqual([other.id]);
    const waitingOut = applyFailure(markSending(state, takeBatch(state, 0)!, 5, null), 'category-1', 5, 'retry');
    expect(takeBatch(waitingOut, 6)?.categoryUuid).toBe('category-2');
  });

  it('clears only the discarded category’s block', () => {
    const first = tap();
    const second = tap({ categoryUuid: 'category-2' });
    let state = withTaps(first, second);
    state = applyFailure(markSending(state, takeBatch(state, 0)!, 5, null), 'category-1', 5, 'refused');
    state = applyFailure(markSending(state, takeBatch(state, 6)!, 6, null), 'category-2', 6, 'refused');
    const discarded = discardWaiting(state, 'category-2');
    expect(isCategoryBlocked(discarded, 'category-1')).toBe(true);
    expect(isCategoryBlocked(discarded, 'category-2')).toBe(false);
    expect(waitingFor(discarded, 'category-1').map((waiting) => waiting.id)).toEqual([first.id]);
  });

  it('never discards a tap in flight', () => {
    const sent = tap();
    const state = withTaps(sent);
    const sending = addTap(markSending(state, takeBatch(state, 0)!, 5, null), tap());
    const discarded = discardWaiting(sending, 'category-1');
    expect(waitingFor(discarded, 'category-1').map((waiting) => waiting.id)).toEqual([sent.id]);
  });
});

describe('comp score outbox: storage', () => {
  it('reads back what it wrote, without the batch in flight or the wait', () => {
    const first = tap();
    const state = withTaps(first, tap({ kind: 'void', entrantUuid: null, rungUuid: null, targetEventId: 'e1' }));
    const sending = markSending(state, takeBatch(state, 0)!, 5, { revision: 3 });
    const failed = applyFailure(sending, 'category-1', 6, 'retry');
    const restored = parseOutbox<Base>(serializeOutbox(failed));
    expect(restored?.waiting).toEqual(failed.waiting);
    expect(restored?.pinned).toEqual({ 'category-1': { revision: 3 } });
    expect(restored?.inFlight).toBeNull();
    expect(restored?.retryAt).toEqual({});
    expect(restored?.failures).toEqual({ 'category-1': 1 });
  });

  it('starts empty with nothing saved and refuses text that is not an outbox', () => {
    expect(parseOutbox(null)).toEqual(emptyOutbox());
    expect(parseOutbox('not json')).toBeNull();
    expect(parseOutbox(JSON.stringify({ version: 9 }))).toBeNull();
  });

  it('drops one unreadable tap, never the rest', () => {
    const good = tap();
    const text = JSON.stringify({ version: 1, waiting: [{ id: 3 }, good], history: [], failures: 0, pinned: {} });
    expect(parseOutbox<Base>(text)?.waiting.map((waiting) => waiting.id)).toEqual([good.id]);
  });

  it('keeps the newest answered taps only', () => {
    let state = emptyOutbox<Base>();
    const taps = Array.from({ length: HISTORY_LIMIT + 3 }, () => tap());
    for (const next of taps) {
      state = addTap(state, next);
    }
    const all = applyResults(
      markSending(state, { compUuid: 'comp-1', categoryUuid: 'category-1', taps }, 0, null),
      'category-1',
      taps.map((next, index) => ({ id: next.id, accepted: true, seq: index + 1, reason: null })),
    ).state;
    expect(all.history).toHaveLength(HISTORY_LIMIT);
    expect(all.history[0].id).toBe(taps[3].id);
  });
});
