import { describe, expect, it } from 'vitest';
import {
  addTap,
  applyResults,
  dismissRefusal,
  emptyOutbox,
  markSending,
  parseOutbox,
  serializeOutbox,
  takeBatch,
  type CompOutboxState,
  type CompTap,
  type CompTapResult,
} from '../comp-score-outbox';
import { padRefusals, refusedUndos } from '../comp-pad-refusals';
import { judgePadModel } from '../comp-judge-pad-model';
import { ENTRANTS, ladder, makeTap, rungId, snapshotOf } from './comp-live-test-snapshot';

type Base = { revision: number };

const SETUP = { entrants: ENTRANTS };

/** Sends every waiting tap as one batch and applies the server's answers. */
function answer(state: CompOutboxState<Base>, results: CompTapResult[]): CompOutboxState<Base> {
  const batch = takeBatch(state, 0);
  if (!batch) {
    throw new Error('nothing to send');
  }
  return applyResults(markSending(state, batch, 0, null), batch.categoryUuid, results).state;
}

function withTaps(...taps: CompTap[]): CompOutboxState<Base> {
  return taps.reduce((state, tap) => addTap(state, tap), emptyOutbox<Base>());
}

const accept = (tap: CompTap, seq: number): CompTapResult => ({ id: tap.id, accepted: true, seq, reason: null });
const refuse = (tap: CompTap, reason: string | null): CompTapResult => ({
  id: tap.id,
  accepted: false,
  seq: null,
  reason,
});

describe('padRefusals', () => {
  it('names the climber of the go a refused Undo was for', () => {
    const fall = makeTap('fall', 'sam', rungId(1));
    const undo = makeTap('void', null, null, fall.id);
    let state = answer(withTaps(fall), [accept(fall, 1)]);
    state = answer(addTap(state, undo), [refuse(undo, 'unknown_target')]);

    expect(padRefusals(SETUP, state.waiting, state.history)).toEqual([
      { id: undo.id, kind: 'void', entrantUuid: 'sam', name: 'Sam', runningOrder: 1, reason: 'unknown_target' },
    ]);
    // The go's own row says its Undo didn't apply; the go still counts.
    expect(refusedUndos(state.history).get(fall.id)).toEqual({ reason: 'unknown_target' });
  });

  it('shows a refused Sent with the server’s reason', () => {
    const top = makeTap('top', 'mia', rungId(1));
    const state = answer(withTaps(top), [refuse(top, 'already_topped')]);

    expect(padRefusals(SETUP, state.waiting, state.history)).toEqual([
      { id: top.id, kind: 'top', entrantUuid: 'mia', name: 'Mia', runningOrder: 2, reason: 'already_topped' },
    ]);
  });

  it('in a batch with one counted and one refused tap, shows only the refused one', () => {
    const fall = makeTap('fall', 'sam', rungId(1));
    const top = makeTap('top', 'mia', rungId(1));
    const state = answer(withTaps(fall, top), [accept(fall, 1), refuse(top, 'rung_not_active')]);

    expect(state.waiting).toEqual([]);
    expect(padRefusals(SETUP, state.waiting, state.history).map((refusal) => refusal.id)).toEqual([top.id]);
  });

  it('keeps a refusal until a later tap for that climber counts, not another climber’s', () => {
    const top = makeTap('top', 'mia', rungId(1));
    let state = answer(withTaps(top), [refuse(top, 'rung_not_active')]);
    const samFell = makeTap('fall', 'sam', rungId(1));
    state = answer(addTap(state, samFell), [accept(samFell, 1)]);
    expect(padRefusals(SETUP, state.waiting, state.history)).toHaveLength(1);

    const miaFell = makeTap('fall', 'mia', rungId(1));
    state = answer(addTap(state, miaFell), [accept(miaFell, 2)]);
    expect(padRefusals(SETUP, state.waiting, state.history)).toEqual([]);
  });

  it('clears a refused Undo once another Undo of that climber’s go counts', () => {
    const fall = makeTap('fall', 'sam', rungId(1));
    const firstUndo = makeTap('void', null, null, fall.id);
    const secondUndo = makeTap('void', null, null, fall.id);
    let state = answer(withTaps(fall), [accept(fall, 1)]);
    state = answer(addTap(state, firstUndo), [refuse(firstUndo, 'category_closed')]);
    state = answer(addTap(state, secondUndo), [accept(secondUndo, 2)]);

    expect(padRefusals(SETUP, state.waiting, state.history)).toEqual([]);
  });

  it('drops a dismissed refusal, and dismissing twice changes nothing', () => {
    const top = makeTap('top', 'mia', rungId(1));
    const refused = answer(withTaps(top), [refuse(top, 'already_topped')]);
    const dismissed = dismissRefusal(refused, top.id);

    expect(padRefusals(SETUP, dismissed.waiting, dismissed.history)).toEqual([]);
    expect(dismissRefusal(dismissed, top.id)).toBe(dismissed);
    expect(dismissRefusal(refused, 'not-a-tap')).toBe(refused);
  });

  it('after a relaunch, still shows a refused record from the saved history, and remembers a dismissal', () => {
    const fall = makeTap('fall', 'sam', rungId(1));
    const top = makeTap('top', 'mia', rungId(1));
    const saved = answer(withTaps(fall, top), [refuse(fall, 'entrant_out'), refuse(top, 'already_topped')]);
    const relaunched = parseOutbox<Base>(serializeOutbox(dismissRefusal(saved, fall.id)));
    if (!relaunched) {
      throw new Error('outbox did not parse');
    }

    expect(padRefusals(SETUP, relaunched.waiting, relaunched.history)).toEqual([
      expect.objectContaining({ id: top.id, kind: 'top', name: 'Mia', reason: 'already_topped' }),
    ]);
  });

  it('lists newest first, and an Undo whose go is no longer on the phone with no climber', () => {
    const lost = makeTap('void', null, null, 'gone-from-history');
    const top = makeTap('top', 'mia', rungId(1));
    const state = answer(withTaps(lost, top), [refuse(lost, 'unknown_target'), refuse(top, 'already_topped')]);

    expect(padRefusals(SETUP, state.waiting, state.history).map((refusal) => [refusal.id, refusal.name])).toEqual([
      [top.id, 'Mia'],
      [lost.id, null],
    ]);
  });
});

describe('judgePadModel refusals', () => {
  it('carries the refusals and marks the go whose Undo was refused', () => {
    const fall = makeTap('fall', 'sam', rungId(1));
    const undo = makeTap('void', null, null, fall.id);
    let state = answer(withTaps(fall), [accept(fall, 1)]);
    state = answer(addTap(state, undo), [refuse(undo, 'unknown_target')]);
    const snapshot = snapshotOf(ladder(1), []);

    const model = judgePadModel({
      snapshot,
      category: snapshot.categories[0],
      waiting: state.waiting,
      history: state.history,
    });

    expect(model?.refusals.map((refusal) => refusal.id)).toEqual([undo.id]);
    expect(model?.taps).toEqual([
      expect.objectContaining({
        id: fall.id,
        state: 'counted',
        canUndo: true,
        undoRefusal: { reason: 'unknown_target' },
      }),
    ]);
  });
});
