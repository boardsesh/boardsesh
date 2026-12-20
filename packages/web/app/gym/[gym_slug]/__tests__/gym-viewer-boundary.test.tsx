import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { useReportRequest } from '@/app/components/directory-reports/use-report-request';
import { GymViewerProvider } from '../gym-viewer-context';

const state = vi.hoisted(() => ({
  status: 'loading',
  account: null as { user: { id: string }; authSessionId: string } | null,
}));
vi.mock('@/app/components/marketing/marketing-session-store', () => ({
  useMarketingSession: () => ({ session: { status: state.status, data: state.account } }),
}));
const auth = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@/app/components/providers/session-provider', () => ({
  useOptionalBrowserSession: () => ({ status: state.status, data: state.account }),
}));
vi.mock('@/app/components/providers/auth-modal-provider', () => ({
  useAuthModal: () => ({ openAuthModal: auth.open }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const navigation = vi.hoisted(() => ({ reload: vi.fn() }));
vi.mock('../gym-viewer-navigation', () => ({ reloadGymViewerDocument: navigation.reload }));
const reload = navigation.reload;
beforeEach(() => {
  state.status = 'loading';
  state.account = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('gym server viewer boundary', () => {
  it('keeps server content visible while account authority is loading', () => {
    render(
      <GymViewerProvider expectedViewerKey="account:login">
        <p>Gym details</p>
      </GymViewerProvider>,
    );
    expect(screen.getByText('Gym details')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('accepts the matching server account and login', () => {
    state.status = 'authenticated';
    state.account = { user: { id: 'account' }, authSessionId: 'login' };
    render(
      <GymViewerProvider expectedViewerKey="account:login">
        <p>Gym details</p>
      </GymViewerProvider>,
    );
    expect(screen.getByText('Gym details')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ['another:login', 'account', 'login'],
    ['account:old-login', 'account', 'new-login'],
    ['anonymous', 'account', 'login'],
    ['account:login', null, null],
  ])('retires mismatched SSR %s before mounting action effects', (expected, account, login) => {
    state.status = account ? 'authenticated' : 'unauthenticated';
    state.account = account && login ? { user: { id: account }, authSessionId: login } : null;
    const action = vi.fn();
    function ActionProbe() {
      useEffect(action, []);
      return <p>Private gym details</p>;
    }
    render(
      <GymViewerProvider expectedViewerKey={expected}>
        <ActionProbe />
      </GymViewerProvider>,
    );
    expect(screen.queryByText('Private gym details')).toBeNull();
    expect(action).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });
});

it('retains a direct anonymous report through email login retirement and reopens after reload', async () => {
  state.status = 'unauthenticated';
  window.history.replaceState(null, '', '/gym/crux?report=board-a#boards');
  const opened = vi.fn();
  function ReportProbe() {
    const request = useReportRequest({ onOpen: opened, isKnownKey: () => true, preserveAnonymousReturn: true });
    return <button onClick={() => request('board-a')}>Report</button>;
  }
  const view = render(
    <GymViewerProvider expectedViewerKey="anonymous">
      <ReportProbe />
    </GymViewerProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Report' }));
  await waitFor(() => expect(auth.open).toHaveBeenCalledOnce());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  expect(window.location.search).toBe('?report=board-a');
  state.status = 'authenticated';
  state.account = { user: { id: 'account' }, authSessionId: 'login' };
  view.rerender(
    <GymViewerProvider expectedViewerKey="anonymous">
      <ReportProbe />
    </GymViewerProvider>,
  );
  expect(reload).toHaveBeenCalledOnce();
  expect(window.location.search).toBe('?report=board-a');
  expect(window.location.hash).toBe('#boards');
  view.unmount();
  opened.mockClear();
  render(
    <GymViewerProvider expectedViewerKey="account:login">
      <ReportProbe />
    </GymViewerProvider>,
  );
  await waitFor(() => expect(opened).toHaveBeenCalledWith('board-a'));
});
