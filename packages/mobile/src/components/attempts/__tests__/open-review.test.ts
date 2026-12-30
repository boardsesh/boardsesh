import { expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import { clearIntent, holdWizard, openReview, reviewIntent, showReview } from '../open-review';

const push = vi.hoisted(() => vi.fn());
const dismissTo = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({ router: { push, dismissTo } }));

it('never routes a retired archive and sends no private parameters to the router', () => {
  const current = vi.fn(() => true);
  const archive = { current } as unknown as Archive;
  const session = { id: 's1', startedAt: 1, endedAt: 2 };
  openReview(archive, 'add', 'session', session);
  openReview(archive, 'resume', 'logbook');
  expect(push.mock.calls).toEqual([['/review-videos']]);
  const intent = reviewIntent();
  expect(intent).toEqual({ archive, mode: 'add', surface: 'session', session });
  clearIntent(intent);
  current.mockReturnValue(false);
  openReview(archive, 'add', 'logbook');
  expect(reviewIntent()).toBeNull();
  expect(push).toHaveBeenCalledTimes(1);
});

it('takes the step of an import along, to a new review and to one that is open', () => {
  const archive = { current: () => true } as unknown as Archive;
  showReview(archive, false, 'check', 'home');
  expect(reviewIntent()).toMatchObject({ mode: 'resume', surface: 'home', step: 'check' });
  clearIntent(reviewIntent());
  showReview(archive, true, 'done');
  showReview(archive, true);
  expect(dismissTo.mock.calls).toEqual([
    [{ pathname: '/review-videos', params: { step: 'done' } }],
    ['/review-videos'],
  ]);
  expect(reviewIntent()).toBeNull();
});

it("goes back to the import's screens for as long as they are open", () => {
  const archive = { current: () => true } as unknown as Archive;
  dismissTo.mockClear();
  const leave = holdWizard();
  showReview(archive, false, 'check');
  expect(dismissTo).toHaveBeenCalledWith({ pathname: '/review-videos', params: { step: 'check' } });
  expect(reviewIntent()).toBeNull();
  leave();
  leave();
  const again = holdWizard();
  showReview(archive, false);
  expect(dismissTo).toHaveBeenCalledTimes(2);
  again();
  showReview(archive, false);
  expect(reviewIntent()).toMatchObject({ mode: 'resume' });
  clearIntent(reviewIntent());
});
