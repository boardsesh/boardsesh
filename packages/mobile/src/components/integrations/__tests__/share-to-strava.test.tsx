// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { fireEvent, render } from '@testing-library/react';
import type { IntegrationExportResult, IntegrationStatus } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  platform: {
    OS: 'ios',
    select: (choices: Record<string, unknown>) => choices.ios ?? choices.default,
  },
  status: undefined as IntegrationStatus | undefined,
  exported: null as IntegrationExportResult | null,
  ready: true,
  offline: false,
  pending: false,
  fetching: false,
  finalizing: false,
  active: true,
  statusRead: vi.fn(),
  failed: false,
  sync: vi.fn(),
  refetch: vi.fn(),
  finalize: vi.fn(),
  openURL: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../lib/app-visibility', () => ({ useIsAppActive: () => mocks.active }));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
  Platform: mocks.platform,
  PlatformColor: (name: string) => name,
  StyleSheet: { create: (styles: unknown) => styles },
  Linking: { openURL: mocks.openURL },
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8 } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#666' } }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../lib/graphql/hooks/use-integrations', () => ({
  useIntegrationStatuses: () => ({ data: mocks.status ? [mocks.status] : [] }),
  useSessionIntegrationExport: (...args: unknown[]) => {
    mocks.statusRead(...args);
    return {
      data: mocks.exported,
      isPending: mocks.pending,
      isFetching: mocks.fetching,
      isError: mocks.failed,
      refetch: mocks.refetch,
    };
  },
  useSyncSessionToIntegration: () => ({ mutate: mocks.sync, isPending: false }),
  useSessionExportReadiness: () => ({ ready: mocks.ready, finalizing: mocks.finalizing, offline: mocks.offline }),
  useFinalizeIntegrationSession: mocks.finalize,
}));
vi.mock('../../../lib/integrations/session-export-readiness', () => ({
  SessionExportNotReadyError: class extends Error {},
}));
vi.mock('../SessionShareCard', () => ({
  SessionShareCard: ({ disabled }: { disabled: boolean }) => createElement('button', { disabled }, 'card'),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) =>
    createElement('button', { onClick: onPress, disabled }, title),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', {}, children),
}));

import { ShareToStravaButton } from '../ShareToStravaButton';

function exportResult(state: IntegrationExportResult['state']): IntegrationExportResult {
  return { provider: 'STRAVA', sessionId: 'session-1', state, externalActivityId: null };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.platform.OS = 'ios';
  mocks.finalizing = false;
  mocks.active = true;
  mocks.ready = true;
  mocks.offline = false;
  mocks.pending = false;
  mocks.fetching = false;
  mocks.failed = false;
  mocks.exported = null;
  mocks.status = { provider: 'STRAVA', connected: true, available: true, autoSyncEnabled: false, status: 'active' };
  mocks.openURL.mockResolvedValue(undefined);
});

describe('Strava session actions', () => {
  it('waits for automatic export without a manual tap and opens the completed activity', () => {
    mocks.finalizing = true;
    mocks.status = { ...mocks.status!, autoSyncEnabled: true };
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(mocks.statusRead).toHaveBeenLastCalledWith('session-1', true, true);
    expect(screen.queryByText('summary.shareToStrava')).toBeNull();
    fireEvent.click(screen.getByText('summary.sharingToStrava'));
    mocks.active = false;
    screen.rerender(<ShareToStravaButton sessionId="session-1" />);
    expect(mocks.statusRead).toHaveBeenLastCalledWith('session-1', false, true);
    mocks.active = true;
    mocks.finalizing = false;
    mocks.fetching = true;
    screen.rerender(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.queryByText('summary.shareToStrava')).toBeNull();
    mocks.fetching = false;
    mocks.exported = { ...exportResult('SUCCEEDED'), externalActivityId: '42' };
    screen.rerender(<ShareToStravaButton sessionId="session-1" />);
    fireEvent.click(screen.getByText('summary.viewOnStrava'));
    expect(mocks.openURL).toHaveBeenCalledWith('https://www.strava.com/activities/42');
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('offers an explicit retry for a confirmed failure', () => {
    mocks.exported = exportResult('FAILED');
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    fireEvent.click(screen.getByText('summary.retryStrava'));
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it('shows the saved server activity immediately after reopening a recap', () => {
    mocks.exported = { ...exportResult('SUCCEEDED'), externalActivityId: '12345' };
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    fireEvent.click(screen.getByText('summary.viewOnStrava'));
    expect(mocks.openURL).toHaveBeenCalledWith('https://www.strava.com/activities/12345');
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('never calls a pending claim successful or allows a duplicate upload', () => {
    mocks.exported = exportResult('QUEUED');
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.queryByText('summary.viewOnStrava')).toBeNull();
    fireEvent.click(screen.getByText('summary.sharingToStrava'));
    expect(mocks.sync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('summary.stravaCheckStatus'));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it('keeps a single status check if refreshing a queued export fails', () => {
    mocks.exported = exportResult('QUEUED');
    mocks.failed = true;
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.getAllByText('summary.stravaCheckStatus')).toHaveLength(1);
  });

  it('keeps a purged success non-actionable and never resends it', () => {
    mocks.exported = exportResult('SUCCEEDED');
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.queryByText('summary.viewOnStrava')).toBeNull();
    expect(screen.getByText('summary.stravaAlreadyShared')).toBeTruthy();
    expect(screen.queryByText('summary.shareToStrava')).toBeNull();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('does not offer a blind retry for an uncertain remote create', () => {
    mocks.exported = exportResult('UNCERTAIN');
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.getByText('summary.stravaUncertain')).toBeTruthy();
    expect(screen.queryByText('summary.shareToStrava')).toBeNull();
  });

  it('keeps the card available before Strava registration or connection', () => {
    mocks.status = { provider: 'STRAVA', connected: false, available: false, autoSyncEnabled: false };
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.getByText('card').hasAttribute('disabled')).toBe(false);
    expect(screen.queryByText('summary.shareToStrava')).toBeNull();
    // No connection, no export row to read.
    expect(mocks.statusRead).toHaveBeenLastCalledWith('session-1', false, false);
  });

  it('holds the card for a climber without Strava until the session has synced', () => {
    mocks.status = { provider: 'STRAVA', connected: false, available: true, autoSyncEnabled: false, status: null };
    mocks.ready = false;
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.getByText('card').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('summary.stravaWaitingForSync')).toBeTruthy();
    expect(screen.queryByText('summary.shareToStrava')).toBeNull();
    expect(mocks.statusRead).toHaveBeenLastCalledWith('session-1', false, false);
  });

  it('blocks both upload and card capture while the outbox is pending', () => {
    mocks.ready = false;
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    fireEvent.click(screen.getByText('summary.shareToStrava'));
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(screen.getByText('card').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('summary.stravaWaitingForSync')).toBeTruthy();
  });

  it('requires explicit auto-sync opt-in before finalization', () => {
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(mocks.finalize).toHaveBeenLastCalledWith('session-1', false, false);
    mocks.status = { ...mocks.status!, autoSyncEnabled: true };
    screen.rerender(<ShareToStravaButton sessionId="session-1" />);
    expect(mocks.finalize).toHaveBeenLastCalledWith('session-1', true, false);
  });

  it('holds uploads while server state is unknown after a failed status query', () => {
    mocks.failed = true;
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    fireEvent.click(screen.getByText('summary.shareToStrava'));
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(screen.getByText('summary.stravaCheckStatus')).toBeTruthy();
  });

  it('renders nothing on the web, where Strava connect is not offered', () => {
    mocks.platform.OS = 'web';
    const screen = render(<ShareToStravaButton sessionId="session-1" />);
    expect(screen.container.textContent).toBe('');
  });

  it('says the spots are full only where the Strava block already speaks', () => {
    mocks.status = { ...mocks.status!, available: false, unavailableReason: 'full' };
    const connected = render(<ShareToStravaButton sessionId="session-1" />);
    expect(connected.getByText('integrations.strava.full')).toBeTruthy();
    connected.unmount();
    mocks.status = {
      provider: 'STRAVA',
      connected: false,
      available: false,
      unavailableReason: 'full',
      autoSyncEnabled: false,
    };
    const notConnected = render(<ShareToStravaButton sessionId="session-1" />);
    expect(notConnected.queryByText('integrations.strava.full')).toBeNull();
  });
});
