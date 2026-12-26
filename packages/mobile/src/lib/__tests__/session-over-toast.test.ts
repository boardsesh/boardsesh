import { QueryClient } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { showSessionOver } from '../session-over-toast';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('expo-router', () => ({ router: { push } }));
vi.mock('../routing/session-detail-href', () => ({ sessionDetailHref: (id: string) => `/session/${id}` }));

const show = vi.fn();
const t = (key: string) => key;
beforeEach(() => vi.clearAllMocks());

it('leads to the page with the logs of the session', () => {
  showSessionOver(show, t, 's1', 'left', new QueryClient());
  const [message, variant, , action] = show.mock.calls[0];
  expect([message, variant, action.label]).toEqual(['mobile.toast.leftSession', 'success', 'mobile.toast.seeSession']);
  action.onPress();
  expect(push).toHaveBeenCalledWith('/session/s1');
});

it('offers nothing for a session without logs, which has no page', () => {
  const queryClient = new QueryClient();
  for (const detail of [null, { ticks: [] }]) {
    queryClient.setQueryData(['sessionDetail', 's1'], detail);
    showSessionOver(show, t, 's1', 'ended', queryClient);
    expect(show).toHaveBeenLastCalledWith('mobile.toast.sessionEnded', 'success', undefined, undefined);
  }
});
