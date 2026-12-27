import { expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import { clearIntent, openReview, reviewIntent } from '../open-review';

const push = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({ router: { push } }));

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
