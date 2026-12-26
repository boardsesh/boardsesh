// @vitest-environment jsdom
//
// What Clear list and Remove sent climbs ask and say. What they do to the server
// and the phone: `lib/climb-later/__tests__/climb-later-clear.test.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import type { ClimbLaterClearScope } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  showToast: vi.fn(),
  plan: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (options?.count === undefined ? key : `${key}(${options.count})`),
  }),
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../lib/climb-later/climb-later-clear', () => ({
  planClimbLaterClear: mocks.plan,
  clearClimbLater: mocks.clear,
}));

import { useClearClimbLater } from '../use-clear-climb-later';

const CLEAR = 'library.smart.climbLater.clear';
const REMOVE_SENT = 'library.smart.climbLater.removeSent';
/** As the server counted them when the confirm opened. */
const planOf = (climbCount: number, sentCount: number, leftBehind = { ALL: 0, SENT: 0 }) => ({
  climbCount,
  sentCount,
  savedBefore: '2026-12-01T10:00:00.000Z',
  session: {},
  leftBehind,
});

async function choose(scope: ClimbLaterClearScope) {
  const { result } = renderHook(() => useClearClimbLater());
  await act(async () => result.current(scope));
}

beforeEach(() => {
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.showToast.mockReset();
  mocks.plan.mockReset().mockResolvedValue(planOf(30, 4));
  mocks.clear.mockReset().mockResolvedValue(30);
  onlineManager.setOnline(true);
});
afterEach(() => onlineManager.setOnline(true));

describe('the confirm', () => {
  it('of Clear list says how many climbs go, and how many of them are sent', async () => {
    await choose('ALL');
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: `${CLEAR}.title(30)`,
        message: `${CLEAR}.messageWithSent(4)`,
        confirmLabel: `${CLEAR}.action`,
        destructive: true,
      }),
    );
  });

  it('of Clear list names no sent climbs when there are none', async () => {
    mocks.plan.mockResolvedValue(planOf(3, 0));
    await choose('ALL');
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: `${CLEAR}.title(3)`, message: `${CLEAR}.message` }),
    );
  });

  it('of Remove sent climbs counts only those', async () => {
    await choose('SENT');
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: `${REMOVE_SENT}.title(4)`,
        message: `${CLEAR}.message`,
        confirmLabel: `${REMOVE_SENT}.action`,
        destructive: true,
      }),
    );
  });
});

describe('a climb that never reached the server', () => {
  const leftBehind = { ALL: 2, SENT: 1 };

  it.each([
    ['ALL', `${CLEAR}.messageWithSent(4) ${CLEAR}.leftBehind(2)`],
    ['SENT', `${CLEAR}.message ${CLEAR}.leftBehind(1)`],
  ] as const)('is said to stay, before they decide (%s)', async (scope, message) => {
    mocks.plan.mockResolvedValue(planOf(30, 4, leftBehind));
    await choose(scope);
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message }));
  });

  it('is what they hear about when there is nothing else', async () => {
    mocks.plan.mockResolvedValue(planOf(0, 0, leftBehind));
    await choose('ALL');
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.leftBehind(2)`, 'info');
  });
});

describe('a confirmed clear', () => {
  it.each(['ALL', 'SENT'] as const)('takes off what was counted (%s), and says how many really went', async (scope) => {
    // One was taken off on another phone while the confirm was open.
    mocks.clear.mockResolvedValue(3);
    const plan = planOf(30, 4);
    mocks.plan.mockResolvedValue(plan);
    await choose(scope);
    expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(plan, scope);
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.done(3)`, 'success');
  });

  it('asks again with the new number when more would go by now, and says why', async () => {
    const secondPlan = planOf(30, 6);
    mocks.plan.mockResolvedValueOnce(planOf(30, 4)).mockResolvedValueOnce(secondPlan);
    mocks.clear.mockResolvedValueOnce('changed').mockResolvedValueOnce(6);
    await choose('SENT');
    expect(mocks.confirm.mock.calls.map(([asked]) => [asked.title, asked.message])).toEqual([
      [`${REMOVE_SENT}.title(4)`, `${CLEAR}.message`],
      [`${REMOVE_SENT}.title(6)`, `${CLEAR}.changed ${CLEAR}.message`],
    ]);
    expect(mocks.clear).toHaveBeenLastCalledWith(secondPlan, 'SENT');
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.done(6)`, 'success');
  });

  it('takes nothing off when they do not want the new number', async () => {
    mocks.clear.mockResolvedValueOnce('changed');
    mocks.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await choose('ALL');
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('says there was nothing left when another phone was first', async () => {
    mocks.clear.mockResolvedValue(0);
    await choose('ALL');
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.nothing`, 'info');
  });

  it('says nothing to another account', async () => {
    mocks.clear.mockResolvedValue(null);
    await choose('ALL');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });
});

describe('nothing is taken off', () => {
  afterEach(() => expect(mocks.clear).not.toHaveBeenCalled());

  it('when the climber backs out', async () => {
    mocks.confirm.mockResolvedValue(false);
    await choose('ALL');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('and nothing is asked when the server counts none', async () => {
    mocks.plan.mockResolvedValue(planOf(3, 0));
    await choose('SENT');
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.nothing`, 'info');
  });

  it('and nothing is asked while saves of this phone are still on their way', async () => {
    mocks.plan.mockResolvedValue('syncing');
    await choose('ALL');
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.syncing`, 'error');
  });

  it('and nothing is asked when the account changed while counting', async () => {
    mocks.plan.mockResolvedValue(null);
    await choose('ALL');
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('with no signal, which it says before counting', async () => {
    onlineManager.setOnline(false);
    await choose('ALL');
    expect(mocks.plan).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.needsConnection`, 'error');
  });

  it('when the server cannot count them', async () => {
    mocks.plan.mockRejectedValue(new Error('Cannot query field "climbLaterClearPreview" on type "Query".'));
    await choose('SENT');
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(`${CLEAR}.failed`, 'error');
  });
});

it('says it needs a connection when the signal goes while clearing, and something else when the server says no', async () => {
  mocks.clear.mockRejectedValue(new TypeError('Network request failed'));
  await choose('ALL');
  expect(mocks.showToast).toHaveBeenLastCalledWith(`${CLEAR}.needsConnection`, 'error');
  mocks.clear.mockRejectedValue(new Error('Internal server error'));
  await choose('ALL');
  expect(mocks.showToast).toHaveBeenLastCalledWith(`${CLEAR}.failed`, 'error');
});

it('opens one confirm for two taps, and another once the first is done', async () => {
  let count: (plan: unknown) => void = () => undefined;
  mocks.plan.mockReturnValueOnce(new Promise((resolve) => (count = resolve)));
  mocks.confirm.mockResolvedValue(false);
  const { result } = renderHook(() => useClearClimbLater());
  act(() => {
    result.current('ALL');
    result.current('SENT');
  });
  await act(async () => count(planOf(30, 4)));
  expect(mocks.confirm).toHaveBeenCalledOnce();
  await act(async () => result.current('SENT'));
  expect(mocks.confirm).toHaveBeenCalledTimes(2);
});
