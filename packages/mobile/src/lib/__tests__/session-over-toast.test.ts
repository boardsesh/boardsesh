import { QueryClient } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { publishNavigationScope } from '../routing/scoped-navigation';
import { showSessionOver } from '../session-over-toast';

const { push, dismissTo } = vi.hoisted(() => ({ push: vi.fn(), dismissTo: vi.fn() }));
vi.mock('expo-router', () => ({ router: { push, dismissTo }, useRouter: () => ({}) }));

const show = vi.fn();
const t = (key: string) => key;
beforeEach(() => vi.clearAllMocks());

const press = () => {
  const [message, variant, , action] = show.mock.lastCall!;
  expect([message, variant, action.label]).toEqual(['mobile.toast.leftSession', 'success', 'mobile.toast.seeSession']);
  action.onPress();
};

it.each([
  [['(tabs)', 'discover'], '/(tabs)/discover/session/[sessionId]'],
  [['wall-display'], '/wall-display/session/[sessionId]'],
])('opens the session in the stack on screen: %s', (segments, pathname) => {
  showSessionOver(show, t, 's1', 'left', new QueryClient());
  // Where the climber is when they tap counts, not where the toast appeared.
  publishNavigationScope(segments);
  press();
  expect(push).toHaveBeenCalledWith({ pathname, params: { sessionId: 's1' } });
  expect(dismissTo).not.toHaveBeenCalled();
});

it.each([['settings'], ['users'], ['account'], ['play']])('goes back to the tabs from %s', (segment) => {
  publishNavigationScope([segment]);
  showSessionOver(show, t, 's1', 'left', new QueryClient());
  press();
  const href = { pathname: '/(tabs)/home/session/[sessionId]', params: { sessionId: 's1' } };
  expect(dismissTo).toHaveBeenCalledWith(href, { withAnchor: true });
  expect(push).not.toHaveBeenCalled();
});

it('trusts an empty read only until something was logged', async () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['sessionDetail', 's1'], null);
  await queryClient.invalidateQueries({ queryKey: ['sessionDetail', 's1'] });
  showSessionOver(show, t, 's1', 'left', queryClient);
  press();
});

it('offers nothing for a session without logs, which has no page', () => {
  const queryClient = new QueryClient();
  for (const detail of [null, { ticks: [] }]) {
    queryClient.setQueryData(['sessionDetail', 's1'], detail);
    showSessionOver(show, t, 's1', 'ended', queryClient);
    expect(show).toHaveBeenLastCalledWith('mobile.toast.sessionEnded', 'success', undefined, undefined);
  }
});
