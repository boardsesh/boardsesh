// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const pushMock = vi.hoisted(() => vi.fn());
const requestMock = vi.hoisted(() => vi.fn());
const reportErrorMock = vi.hoisted(() => vi.fn());
const ctrl = vi.hoisted(() => ({ flag: true, signedIn: true, online: true }));

vi.mock('expo-router', () => ({ router: { push: pushMock } }));
vi.mock('@tanstack/react-query', () => ({ onlineManager: { isOnline: () => ctrl.online } }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));
vi.mock('../../error-reporting', () => ({ reportError: reportErrorMock }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: ctrl.signedIn }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-import-onboarding' ? ctrl.flag : undefined),
}));

import { FIRST_BOARD_OFFER_TIMEOUT_MS } from '../../logbook-import/logbook-offer-deadline';
import {
  hasStashedFirstBoardLogbookOffer,
  resetLogbookOfferSessionForTests,
  stashedLogbookOffer,
  wasLogbookOfferOpenedThisLaunch,
} from '../../logbook-import/logbook-offer-session';
import { openFirstRun, useResolveFirstBoard } from '../use-open-first-board';

const PICKER = { pathname: '/boards', params: { source: 'onboarding', firstBoard: '1' } };
const LOGBOOK = { pathname: '/onboarding', params: { step: 'logbook', source: 'first-board' } };

/** Reads, then opens what the read answered: the gate's order, minus its re-checks. */
function opener() {
  const resolve = renderHook(() => useResolveFirstBoard()).result.current;
  return async () => openFirstRun(await resolve());
}

beforeEach(() => {
  vi.clearAllMocks();
  resetLogbookOfferSessionForTests();
  Object.assign(ctrl, { flag: true, signedIn: true, online: true });
  requestMock.mockResolvedValue({ logbookImportOfferBeforeFirstBoard: 'NEW_ACCOUNT' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useResolveFirstBoard + openFirstRun', () => {
  it('asks the first-board read and opens the logbook step when there is an offer', async () => {
    await opener()();

    expect(String(requestMock.mock.calls[0]?.[0])).toContain('logbookImportOfferBeforeFirstBoard');
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(LOGBOOK);
    // The page starts from this read and knows it opened this launch; the
    // branded page's stash is left alone.
    expect(hasStashedFirstBoardLogbookOffer()).toBe(true);
    expect(stashedLogbookOffer()).toBeNull();
    expect(wasLogbookOfferOpenedThisLaunch()).toBe(true);
  });

  it('opens the picker when the server has no offer', async () => {
    requestMock.mockResolvedValue({ logbookImportOfferBeforeFirstBoard: null });
    await opener()();
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(PICKER);
    expect(hasStashedFirstBoardLogbookOffer()).toBe(false);
    expect(wasLogbookOfferOpenedThisLaunch()).toBe(false);
  });

  it('opens the picker when the read fails', async () => {
    requestMock.mockRejectedValue(new Error('500'));
    await opener()();
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(PICKER);
  });

  it('opens the picker offline, without a request', async () => {
    ctrl.online = false;
    await opener()();
    expect(requestMock).not.toHaveBeenCalled();
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(PICKER);
  });

  it('opens the picker after the deadline when the read hangs', async () => {
    vi.useFakeTimers();
    requestMock.mockReturnValue(new Promise(() => {}));
    const opened = opener()();
    await vi.advanceTimersByTimeAsync(FIRST_BOARD_OFFER_TIMEOUT_MS);
    await opened;
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(PICKER);
  });

  it('keeps no answer that comes after the deadline', async () => {
    vi.useFakeTimers();
    let answer: (value: unknown) => void = () => {};
    requestMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const opened = opener()();
    await vi.advanceTimersByTimeAsync(FIRST_BOARD_OFFER_TIMEOUT_MS);
    await opened;
    answer({ logbookImportOfferBeforeFirstBoard: 'NEW_ACCOUNT' });
    await vi.advanceTimersByTimeAsync(0);
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(PICKER);
    expect(hasStashedFirstBoardLogbookOffer()).toBe(false);
  });

  // The gate re-checks between the halves: a run it drops after the read never
  // opens, so the read alone keeps nothing and opens nothing.
  it('keeps and opens nothing until the answer is opened', async () => {
    const answer = await renderHook(() => useResolveFirstBoard()).result.current();
    expect(answer).toEqual({ entry: 'logbook', offered: true });
    expect(pushMock).not.toHaveBeenCalled();
    expect(hasStashedFirstBoardLogbookOffer()).toBe(false);
    expect(wasLogbookOfferOpenedThisLaunch()).toBe(false);
  });

  // Flag off is today's app: the picker, and no read at all.
  it('opens the picker with the flag off, without a request', async () => {
    ctrl.flag = false;
    await opener()();
    expect(requestMock).not.toHaveBeenCalled();
    expect(pushMock).toHaveBeenCalledExactlyOnceWith(PICKER);
  });

  it('reports a push that throws rather than rejecting', async () => {
    ctrl.flag = false;
    const pushError = new Error('navigator not ready');
    pushMock.mockImplementationOnce(() => {
      throw pushError;
    });
    await expect(opener()()).resolves.toBeUndefined();
    expect(reportErrorMock).toHaveBeenCalledWith(pushError);
  });
});
