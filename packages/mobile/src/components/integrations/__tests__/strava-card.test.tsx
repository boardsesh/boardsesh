// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { IntegrationStatus } from '@boardsesh/shared-schema';

// --- Hoisted mock state, mutated per-test before render ---
const mocks = vi.hoisted(() => ({
  connectStrava: vi.fn<(source: string) => Promise<'connected' | 'error' | 'cancelled' | 'full'>>(),
  showToast: vi.fn(),
  refetch: vi.fn(() => Promise.resolve()),
  autoSyncMutate: vi.fn(),
  disconnectMutate: vi.fn(),
  alert: vi.fn(),
  confirm: vi.fn((_options: unknown) => Promise.resolve(mocks.confirmResult)),
  confirmResult: true,
  statuses: undefined as IntegrationStatus[] | undefined,
  isLoading: false,
}));

vi.mock('../../../lib/integrations', () => ({
  connectStrava: mocks.connectStrava,
}));

vi.mock('../../../lib/graphql/hooks/use-integrations', () => ({
  useIntegrationStatuses: () => ({ data: mocks.statuses, isLoading: mocks.isLoading, refetch: mocks.refetch }),
  useSetIntegrationAutoSync: () => ({ mutate: mocks.autoSyncMutate }),
  useDisconnectIntegration: () => ({ mutate: mocks.disconnectMutate }),
}));

type RNViewProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  View: ({ children }: RNViewProps) => createElement('div', {}, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  ActivityIndicator: () => createElement('div', { 'data-spinner': 'true' }),
  Image: () => createElement('img', { alt: '' }),
  Pressable: ({
    accessibilityLabel,
    onPress,
    disabled,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
    disabled?: boolean;
  }) => createElement('button', { 'data-button': accessibilityLabel, onClick: onPress, disabled }),
  Platform: { OS: 'ios' },
  Alert: { alert: (...args: unknown[]) => mocks.alert(...args) },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { name?: string }) => (opts?.name != null ? `${key}:${opts.name}` : key),
  }),
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { secondaryBackground: '#fff', secondaryLabel: '#888' },
    brandColors: { primary: '#6D28D9', error: '#C81E1E' },
  }),
}));

vi.mock('../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => mocks.confirm,
}));

type TextMockProps = { children?: ReactNode };
vi.mock('../../Text', () => ({
  Text: ({ children }: TextMockProps) => createElement('span', { 'data-text': 'true' }, children),
}));

type ButtonMockProps = { title: string; onPress?: () => void; disabled?: boolean; loading?: boolean };
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled, loading }: ButtonMockProps) =>
    createElement('button', {
      onClick: onPress,
      'data-button': title,
      'data-disabled': disabled ? 'true' : 'false',
      'data-loading': loading ? 'true' : 'false',
    }),
}));

type ListRowMockProps = { title: string; onPress?: () => void };
vi.mock('../../ListRow', () => ({
  ListRow: ({ title, onPress }: ListRowMockProps) =>
    createElement('div', { 'data-listrow': title, onClick: onPress }, title),
}));

type SwitchRowMockProps = { label: string; value?: boolean; onValueChange?: (next: boolean) => void };
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({ label, value, onValueChange }: SwitchRowMockProps) =>
    createElement('button', {
      'data-switch': label,
      'data-value': value ? 'true' : 'false',
      onClick: () => onValueChange?.(!value),
    }),
}));

vi.mock('../../../theme/tokens', () => ({
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 },
  borderRadius: { lg: 12 },
}));

import { StravaCard } from '../StravaCard';

const connectedStatus: IntegrationStatus = {
  provider: 'STRAVA',
  available: true,
  connected: true,
  externalAccountName: 'Marco',
  autoSyncEnabled: true,
  status: 'active',
};

const button = (root: HTMLElement, title: string) =>
  root.querySelector(`[data-button="${title}"]`) as HTMLButtonElement | null;

describe('StravaCard', () => {
  beforeEach(() => {
    mocks.connectStrava.mockReset();
    mocks.showToast.mockReset();
    mocks.refetch.mockClear();
    mocks.autoSyncMutate.mockReset();
    mocks.disconnectMutate.mockReset();
    mocks.alert.mockReset();
    // mockClear (not mockReset) so the default impl reading mocks.confirmResult survives.
    mocks.confirm.mockClear();
    mocks.confirmResult = true;
    mocks.statuses = undefined;
    mocks.isLoading = false;
  });

  it('renders the connect button when disconnected', () => {
    mocks.statuses = [{ provider: 'STRAVA', available: true, connected: false, autoSyncEnabled: false }];
    const { container } = render(<StravaCard />);
    expect(button(container, 'integrations.strava.connect')).not.toBeNull();
    expect(container.querySelector('[data-switch]')).toBeNull();
  });

  it('does not offer a broken OAuth flow before the backend is available', () => {
    mocks.statuses = [{ provider: 'STRAVA', available: false, connected: false, autoSyncEnabled: false }];
    const { container } = render(<StravaCard />);
    expect(button(container, 'integrations.strava.connect')).toBeNull();
    expect(container.textContent).toContain('integrations.strava.unavailable');
  });

  it('tells the climber when saving the automatic-upload choice fails', () => {
    mocks.statuses = [connectedStatus];
    const { container } = render(<StravaCard />);
    fireEvent.click(container.querySelector('[data-switch]')!);
    const options = mocks.autoSyncMutate.mock.calls[0]![1] as { onError: () => void };
    options.onError();
    expect(mocks.showToast).toHaveBeenCalledWith('integrations.toast.autoSyncFailed', 'error');
  });

  it('renders account name, the auto-sync switch, and a disconnect action when connected', () => {
    mocks.statuses = [connectedStatus];
    const { container } = render(<StravaCard />);
    // Account label interpolates the external account name.
    expect(container.querySelector('[data-listrow="integrations.strava.connectedAs:Marco"]')).not.toBeNull();
    expect(container.querySelector('[data-switch="integrations.strava.autoSync"]')).not.toBeNull();
    expect(button(container, 'integrations.strava.disconnect')).not.toBeNull();
    expect(button(container, 'integrations.strava.connect')).toBeNull();
  });

  it('leads the footer with the expiry and keeps Reconnect in the card when the link lapsed', () => {
    mocks.statuses = [{ ...connectedStatus, status: 'expired' }];
    const { container } = render(<StravaCard />);
    expect(button(container, 'integrations.strava.reconnect')).not.toBeNull();
    const footer = [...container.querySelectorAll('[data-text]')].find((node) =>
      node.textContent?.startsWith('integrations.strava.expired'),
    );
    expect(footer?.textContent).toBe('integrations.strava.expired\n\nintegrations.strava.autoSyncDescription');
  });

  it('disconnects when the confirm is accepted', async () => {
    mocks.statuses = [connectedStatus];
    mocks.confirmResult = true;
    const { container } = render(<StravaCard />);
    fireEvent.click(button(container, 'integrations.strava.disconnect')!);
    await waitFor(() => {
      expect(mocks.disconnectMutate).toHaveBeenCalledTimes(1);
    });
  });

  it('does NOT disconnect when the confirm is cancelled', async () => {
    mocks.statuses = [connectedStatus];
    mocks.confirmResult = false;
    const { container } = render(<StravaCard />);
    fireEvent.click(button(container, 'integrations.strava.disconnect')!);
    // Wait until the confirm is requested, then await the very promise the handler
    // awaited — its continuation (the `if (!confirmed) return`) runs before ours,
    // so this is deterministic regardless of the handler's promise-chain depth.
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    await mocks.confirm.mock.results[0]!.value;
    expect(mocks.disconnectMutate).not.toHaveBeenCalled();
  });

  it('shows a success toast and refetches when a connection succeeds', async () => {
    mocks.statuses = [{ provider: 'STRAVA', available: true, connected: false, autoSyncEnabled: false }];
    mocks.connectStrava.mockResolvedValue('connected');
    const { container } = render(<StravaCard />);

    fireEvent.click(button(container, 'integrations.strava.connect')!);

    await waitFor(() => {
      expect(mocks.refetch).toHaveBeenCalledTimes(1);
    });
    expect(mocks.connectStrava).toHaveBeenCalledTimes(1);
    expect(mocks.connectStrava).toHaveBeenCalledWith('settings');
    expect(mocks.showToast).toHaveBeenCalledWith('integrations.toast.connected', 'success');
  });

  it('says the spots are taken instead of "not available yet" when Strava is full', () => {
    mocks.statuses = [
      { provider: 'STRAVA', available: false, unavailableReason: 'full', connected: false, autoSyncEnabled: false },
    ];
    const { container } = render(<StravaCard />);
    expect(button(container, 'integrations.strava.connect')).toBeNull();
    expect(container.textContent).toContain('integrations.strava.full');
    expect(container.textContent).not.toContain('integrations.strava.unavailable');
  });

  it('tells the climber the spots filled while they were on Strava', async () => {
    mocks.statuses = [{ provider: 'STRAVA', available: true, connected: false, autoSyncEnabled: false }];
    mocks.connectStrava.mockResolvedValue('full');
    const { container } = render(<StravaCard />);
    fireEvent.click(button(container, 'integrations.strava.connect')!);
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith('integrations.toast.full', 'info'));
  });
});
