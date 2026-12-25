// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Bar = { title?: string; headerShown?: boolean; headerLeft?: () => ReactNode; headerTransparent?: boolean };
const bar = vi.hoisted(() => ({ options: [] as object[], closed: 0 }));

vi.mock('expo-router', () => ({
  router: { back: () => (bar.closed += 1) },
  Stack: { Screen: ({ options }: { options: object }) => void bar.options.push(options) },
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-stack-screen-options', () => ({
  useStackScreenOptions: () => ({ headerTransparent: true }),
}));
vi.mock('../../HeaderActionButtons', () => ({
  HeaderLeadingButton: (button: { kind: string; accessibilityLabel: string; onPress: () => void }) => (
    <button data-kind={button.kind} aria-label={button.accessibilityLabel} onClick={button.onPress} />
  ),
}));
vi.mock('../../launch-update/hold-until-launch-ready', () => ({ holdUntilLaunchReady: (route: unknown) => route }));
vi.mock('../../../../app/users/[userId]/index', () => ({ default: () => <p>profile</p> }));
vi.mock('../../session/SessionDetailScreen', () => ({ default: () => <p>session</p> }));
vi.mock('../../gym-page/GymPageScreen', () => ({ default: () => <p>gym</p> }));

import ReportedClimberRoute from '../../../../app/moderation/climber/[userId]';
import ReportedGymRoute from '../../../../app/moderation/gym/[gym]';
import ReportedSessionRoute from '../../../../app/moderation/session/[sessionId]';
import { ModerationHeader } from '../ModerationHeader';

beforeEach(() => {
  Object.assign(bar, { options: [], closed: 0 });
});
afterEach(cleanup);
const lastBar = () => bar.options.at(-1) as Bar;
/** What stands in front of the title. */
const close = () => {
  render(<>{lastBar().headerLeft?.()}</>);
  const button = screen.getByRole('button', { name: 'Close' });
  expect(button.dataset.kind).toBe('close');
  fireEvent.click(button);
};

it('names the page, and has a way out in front', () => {
  render(<ModerationHeader title="Reported climbers" />);
  expect(lastBar()).toMatchObject({ title: 'Reported climbers', headerShown: true, headerTransparent: true });
  close();
  expect(bar.closed).toBe(1);
});

it.each([
  ['a profile', 'profile', ReportedClimberRoute],
  ['a gym', 'gym', ReportedGymRoute],
])('is only the way out over %s, which has a title of its own', (_what, page, Route) => {
  render(<Route />);
  expect(screen.getByText(page)).toBeDefined();
  expect(Object.keys(lastBar())).toEqual(['headerLeft']);
  close();
  expect(bar.closed).toBe(1);
});

it('gives a session the look of the bar and the way out, and leaves the title to it', () => {
  render(<ReportedSessionRoute />);
  expect(screen.getByText('session')).toBeDefined();
  expect(Object.keys(lastBar())).toEqual(['headerTransparent', 'headerLeft']);
  close();
  expect(bar.closed).toBe(1);
});
