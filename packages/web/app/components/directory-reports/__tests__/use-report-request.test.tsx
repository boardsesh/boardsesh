import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { useReportRequest } from '../use-report-request';

const mocks = vi.hoisted(() => ({ status: 'unauthenticated', openAuthModal: vi.fn() }));
vi.mock('@/app/components/providers/session-provider', () => ({
  useOptionalBrowserSession: () => ({ status: mocks.status }),
}));
vi.mock('@/app/components/providers/auth-modal-provider', () => ({
  useAuthModal: () => ({ openAuthModal: mocks.openAuthModal }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
function Probe({ preserve = true }: { preserve?: boolean }) {
  const request = useReportRequest({ onOpen: vi.fn(), isKnownKey: () => true, preserveAnonymousReturn: preserve });
  return <button onClick={() => request('board-a')}>Report</button>;
}
beforeEach(() => {
  mocks.status = 'unauthenticated';
  window.history.replaceState(null, '', '/gym/crux');
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('public gym report sign-in continuation', () => {
  it('preserves a direct anonymous return through the cleanup timer and same-tab sign-in', async () => {
    window.history.replaceState(null, '', '/gym/crux?report=board-a#boards');
    render(<Probe />);
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    await waitFor(() => expect(mocks.openAuthModal).toHaveBeenCalledOnce());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(window.location.search).toBe('?report=board-a');
    expect(window.location.hash).toBe('#boards');
    const config = mocks.openAuthModal.mock.calls[0][0] as { onSuccess: () => void };
    act(() => config.onSuccess());
    expect(window.location.search).toBe('?report=board-a');
  });

  it('keeps the first action when session loading settles signed out', async () => {
    mocks.status = 'loading';
    const view = render(<Probe />);
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    expect(mocks.openAuthModal).not.toHaveBeenCalled();
    mocks.status = 'unauthenticated';
    view.rerender(<Probe />);
    await waitFor(() => expect(mocks.openAuthModal).toHaveBeenCalledOnce());
    expect(window.location.search).toBe('?report=board-a');
  });

  it('retains the existing anonymous cleanup behavior for other consumers', async () => {
    window.history.replaceState(null, '', '/gym/crux?report=board-a');
    render(<Probe preserve={false} />);
    await waitFor(() => expect(window.location.search).toBe(''));
  });
});
