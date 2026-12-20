import { describe, expect, it } from 'vitest';
import {
  applyRestCadenceAction,
  commitRestCadenceAction,
  parseRestCadence,
  serializeRestCadence,
  type RestCadenceConfig,
  type RestCadenceInput,
  type RestCadenceState,
} from '../rest-cadence';

const start = 1_800_000_000_000;
const config: RestCadenceConfig = {
  source: 'stage',
  mode: 'afterTick',
  advanceOn: 'tick',
  autoAdvance: true,
  targetSeconds: 60,
};
const tick: RestCadenceInput = {
  action: 'TICK',
  tickStatus: 'send',
  tickQueueItemUuid: 'next',
  tickAcceptanceId: 'second-visit',
};
const boundary: RestCadenceInput = {
  action: 'CONFIGURE',
  config,
  anchor: 'CLEAR',
  tickQueueItemUuid: 'next',
  tickAcceptanceId: 'first-visit',
};
const shorten: RestCadenceInput = {
  ...boundary,
  config: { ...config, targetSeconds: 0, autoAdvanceOnce: true },
  anchor: 'KEEP',
  tickAcceptanceId: tick.tickAcceptanceId,
};
const fire: RestCadenceInput = { action: 'FIRE', expectedRevision: 1 };

function apply(previous: RestCadenceState | null, input: RestCadenceInput, after = 0) {
  const result = applyRestCadenceAction(previous, input, start + after, 'builder');
  if (!result.applicable || !result.next) {
    throw new Error('Expected the clock to run');
  }
  return result.next;
}

const armed = apply(null, { action: 'ARM', config });
const accepted = apply(armed, tick);
const canFire = (clock: RestCadenceState, after: number) =>
  applyRestCadenceAction(clock, fire, start + after, 'holder').applicable;

describe('stage changes racing a crew tick', () => {
  it('retains an incoming tagged tick even when the builder has no prior visit', () => {
    expect(apply(accepted, { ...boundary, tickAcceptanceId: null }, 400)).toEqual(accepted);
  });

  it('opens one claim when a debounced CLEAR shortens the incoming rest from 60 to zero', () => {
    const edit = { ...boundary, config: { ...config, targetSeconds: 0 } };
    const protectedTick = apply(accepted, edit, 10_000);
    expect(protectedTick.tickAcceptanceId).toBe('second-visit');
    expect(canFire(protectedTick, 10_000)).toBe(true);
    expect(canFire(protectedTick, 15_001)).toBe(false);
    expect(canFire(apply(protectedTick, fire, 10_000), 10_001)).toBe(false);
    expect(canFire(apply(accepted, { ...edit, tickAcceptanceId: 'second-visit' }, 10_000), 10_000)).toBe(false);
  });

  it('rechecks the incoming item and ID on a lost compare-and-set', async () => {
    const old = apply(armed, { ...tick, tickAcceptanceId: 'first-visit' });
    const result = await commitRestCadenceAction(
      {
        read: async () => ({ cadence: old, revision: 1 }),
        compareAndSet: async (revision, doc) =>
          revision === 1
            ? { ok: false, revision: 2, doc: serializeRestCadence(accepted) }
            : { ok: true, revision: 3, doc },
      },
      { ...boundary, config: { ...config, targetSeconds: 40 } },
      start + 400,
      'builder',
    );
    expect(result.stored.cadence).toMatchObject({ ...accepted, targetSeconds: 40 });
  });

  it.each([
    { tickAcceptanceId: 'second-visit' },
    { tickQueueItemUuid: 'other' },
    { tickQueueItemUuid: undefined },
    { config: { ...config, source: 'settings' as const } },
  ])('still clears a prior visit, other item, legacy or manual input %j', (changes) => {
    const cleared = apply(accepted, { ...boundary, ...changes }, 400);
    expect(cleared.anchorMs).toBeNull();
    expect(cleared.qualifyingTickAcceptedAtMs).toBeNull();
  });

  it('does not promote a prior acceptance after another unqualified TICK', () => {
    const sendOnly = apply(accepted, { ...shorten, config: { ...config, advanceOn: 'send' } });
    const failed = apply(sendOnly, { ...tick, tickStatus: 'attempt', tickAcceptanceId: 'attempt' }, 100);
    expect(apply(failed, boundary, 400).anchorMs).toBeNull();
    expect(apply(failed, shorten, 10_000).qualifyingTickAcceptedAtMs).toBeNull();
  });
});

describe('late shortening of the same running stage rest', () => {
  it.each([0, 4])('opens one five-second FIRE window for %i seconds', (targetSeconds) => {
    const next = apply(accepted, { ...shorten, config: { ...config, targetSeconds, autoAdvanceOnce: true } }, 10_000);
    expect(next.anchorMs).toBe(start);
    expect(next.qualifyingTickAcceptedAtMs).toBe(start + 10_000);
    expect(canFire(next, 15_000)).toBe(true);
    expect(canFire(next, 15_001)).toBe(false);
    const fired = apply(next, fire, 10_000);
    expect(fired.autoAdvance).toBe(false);
    expect(canFire(fired, 10_001)).toBe(false);
  });

  it('cannot renew the same tick by lengthening and shortening again', () => {
    const once = apply(accepted, shorten, 10_000);
    const restored = parseRestCadence(serializeRestCadence(once));
    const longer = apply(restored, { ...shorten, config }, 13_000);
    expect(canFire(apply(longer, shorten, 20_000), 20_000)).toBe(false);
    expect(canFire(apply(once, shorten, 20_000), 20_000)).toBe(false);
  });

  it.each([
    ['old deadline passed', accepted, shorten, 60_000],
    ['still within grace', accepted, shorten, 5_000],
    ['wrong receipt', accepted, { ...shorten, tickAcceptanceId: 'old' }, 10_000],
    ['different climb', accepted, { ...shorten, tickQueueItemUuid: 'other' }, 10_000],
    ['legacy client', accepted, { ...shorten, tickAcceptanceId: null }, 10_000],
    ['paused', apply(accepted, { action: 'PAUSE' }, 100), shorten, 10_000],
    ['settings', { ...accepted, source: 'settings' as const }, shorten, 10_000],
    ['historical', apply(armed, { ...tick, elapsedMs: 61_000 }), shorten, 10_000],
    [
      'unqualified attempt',
      apply(armed, { ...tick, tickStatus: 'attempt' }),
      { ...shorten, config: { ...config, advanceOn: 'send' as const, targetSeconds: 0 } },
      10_000,
    ],
  ] as const)('never refreshes a claim for %s', (_reason, state, edit, delay) => {
    expect(apply(state, edit, delay).qualifyingTickAcceptedAtMs).toBe(state.qualifyingTickAcceptedAtMs);
  });
});
