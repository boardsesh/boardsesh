// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useEffect } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { IntegrationExportResult, IntegrationStatus } from '@boardsesh/shared-schema';

type CardProps = {
  phase: string;
  remainingSlots: number | null;
  uploadStatus?: string;
  onConnect: () => void;
  onNotNow: () => void;
  onNever: () => void;
  onAcknowledgeFull: () => void;
  onOpenCard: () => void;
};

const mocks = vi.hoisted(() => ({
  connectStrava: vi.fn(),
  accept: vi.fn(),
  dismiss: vi.fn(),
  resolveFull: vi.fn(),
  useStravaPrompt: vi.fn(),
  onScreen: true,
  sync: vi.fn(),
  refetchStatuses: vi.fn(),
  slotsEnabled: [] as boolean[],
  slots: {
    data: { provider: 'STRAVA', available: true, unavailableReason: null, remainingSlots: 7 } as Record<
      string,
      unknown
    > | null,
    isFetched: true,
    isError: false,
  },
  status: { provider: 'STRAVA', available: true, connected: false, autoSyncEnabled: false } as IntegrationStatus,
  exported: null as IntegrationExportResult | null,
  exportPending: false,
  exportError: false,
  ready: true,
}));

vi.mock('react-native', () => ({ Linking: { openURL: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../lib/integrations/strava', () => ({ connectStrava: mocks.connectStrava }));
vi.mock('../../../lib/integrations/use-strava-prompt', () => ({ useStravaPrompt: mocks.useStravaPrompt }));
vi.mock('../../../lib/offline-nudges/use-viewport-exposure', () => ({
  useViewportExposure: (enabled: boolean, onExposed: () => void) => {
    useEffect(() => {
      if (enabled && mocks.onScreen) {
        onExposed();
      }
    }, [enabled, onExposed]);
    return { viewRef: { current: null }, onLayout: () => {} };
  },
}));
vi.mock('../../../lib/graphql/hooks/use-integrations', () => ({
  useStravaSlots: (enabled: boolean) => {
    mocks.slotsEnabled.push(enabled);
    return mocks.slots;
  },
  useIntegrationStatuses: () => ({ data: [mocks.status], refetch: mocks.refetchStatuses }),
  useSessionExportReadiness: () => ({ ready: mocks.ready, offline: false }),
  useSessionIntegrationExport: () => ({
    data: mocks.exported,
    isPending: mocks.exportPending,
    isError: mocks.exportError,
  }),
  useSyncSessionToIntegration: () => ({ mutate: mocks.sync, isPending: false }),
}));
vi.mock('../StravaOnboardingCard', () => ({
  StravaOnboardingCard: (props: CardProps) =>
    createElement(
      'div',
      { 'data-phase': props.phase, 'data-slots': String(props.remainingSlots), 'data-upload': props.uploadStatus },
      createElement('button', { onClick: props.onConnect }, 'connect'),
      createElement('button', { onClick: props.onNotNow }, 'not-now'),
      createElement('button', { onClick: props.onNever }, 'never'),
      createElement('button', { onClick: props.onAcknowledgeFull }, 'ok'),
      createElement('button', { onClick: props.onOpenCard }, 'open-card'),
    ),
}));
vi.mock('../SessionShareCard', () => ({
  SessionShareCardSheet: ({ visible, mode }: { visible: boolean; mode: string }) =>
    createElement('div', { 'data-sheet': mode, 'data-visible': String(visible) }),
}));

import { PostSessionStravaPrompt } from '../PostSessionStravaPrompt';

function phase(container: HTMLElement) {
  return container.querySelector('[data-phase]')?.getAttribute('data-phase') ?? null;
}
function click(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll('button')].find((node) => node.textContent === label);
  fireEvent.click(button!);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.slotsEnabled = [];
  mocks.onScreen = true;
  mocks.slots = {
    data: { provider: 'STRAVA', available: true, unavailableReason: null, remainingSlots: 7 },
    isFetched: true,
    isError: false,
  };
  mocks.status = { provider: 'STRAVA', available: true, connected: false, autoSyncEnabled: false };
  mocks.exported = null;
  mocks.exportPending = false;
  mocks.exportError = false;
  mocks.ready = true;
  mocks.useStravaPrompt.mockReturnValue({
    accept: mocks.accept,
    dismiss: mocks.dismiss,
    resolveFull: mocks.resolveFull,
  });
  mocks.refetchStatuses.mockImplementation(() => {
    // The connect landed: the refetched statuses say so.
    mocks.status = { ...mocks.status, connected: true, status: 'active', autoSyncEnabled: true };
    return Promise.resolve({ data: [mocks.status] });
  });
});

/** The refetch after a cancel or error finds no connection. */
function refetchFindsNothing() {
  mocks.refetchStatuses.mockImplementation(() => Promise.resolve({ data: [mocks.status] }));
}
function upload(container: HTMLElement) {
  return container.querySelector('[data-upload]')?.getAttribute('data-upload');
}

describe('PostSessionStravaPrompt', () => {
  it('offers Strava with the spots once the slots answer, and counts that impression', () => {
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    expect(phase(container)).toBe('offer');
    expect(container.querySelector('[data-slots]')?.getAttribute('data-slots')).toBe('7');
    expect(mocks.useStravaPrompt).toHaveBeenLastCalledWith({ shown: true, remainingSlots: 7 });
  });

  it('does not count an offer the climber has not scrolled to', () => {
    mocks.onScreen = false;
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    expect(phase(container)).toBe('offer');
    expect(mocks.useStravaPrompt).toHaveBeenLastCalledWith({ shown: false, remainingSlots: 7 });
  });

  it('shows nothing until the slots answer, so the spots line never pops in', () => {
    mocks.slots = { data: null, isFetched: false, isError: false };
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    expect(phase(container)).toBeNull();
    expect(mocks.useStravaPrompt).toHaveBeenLastCalledWith({ shown: false, remainingSlots: null });
  });

  it('stays quiet when the spots filled since the screen opened', () => {
    mocks.slots = {
      data: { provider: 'STRAVA', available: false, unavailableReason: 'full', remainingSlots: 0 },
      isFetched: true,
      isError: false,
    };
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    expect(phase(container)).toBeNull();
  });

  it('still offers, without a spots line, when the slots query fails', () => {
    mocks.slots = { data: null, isFetched: false, isError: true };
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    expect(phase(container)).toBe('offer');
    expect(container.querySelector('[data-slots]')?.getAttribute('data-slots')).toBe('null');
  });

  it('connects, accepts, opens the You’re set sheet and uploads this session once', async () => {
    mocks.connectStrava.mockResolvedValue('connected');
    const { container, rerender } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    expect(phase(container)).toBe('connecting');
    expect(mocks.connectStrava).toHaveBeenCalledWith('session_summary');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(container.querySelector('[data-sheet="justConnected"]')?.getAttribute('data-visible')).toBe('true'),
    );
    await waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1));
    expect(mocks.sync.mock.calls[0]![0]).toEqual({ provider: 'STRAVA', sessionId: 'session-1' });
    rerender(<PostSessionStravaPrompt sessionId="session-1" />);
    rerender(<PostSessionStravaPrompt sessionId="session-1" />);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
  });

  it('waits for the session to finish saving before uploading', async () => {
    mocks.connectStrava.mockResolvedValue('connected');
    mocks.ready = false;
    const { container, rerender } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    expect(container.querySelector('[data-upload]')?.getAttribute('data-upload')).toBe('waiting');
    expect(mocks.sync).not.toHaveBeenCalled();
    mocks.ready = true;
    rerender(<PostSessionStravaPrompt sessionId="session-1" />);
    await waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1));
  });

  it('does not upload a session the server already has', async () => {
    mocks.connectStrava.mockResolvedValue('connected');
    mocks.exported = {
      provider: 'STRAVA',
      sessionId: 'session-1',
      state: 'SUCCEEDED',
      externalActivityId: '42',
    } as IntegrationExportResult;
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(container.querySelector('[data-upload]')?.getAttribute('data-upload')).toBe('done');
  });

  it('turns a full result into the full card without recording a dismissal', async () => {
    mocks.connectStrava.mockResolvedValue('full');
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('full'));
    expect(mocks.resolveFull).toHaveBeenCalledTimes(1);
    expect(mocks.dismiss).not.toHaveBeenCalled();
    click(container, 'ok');
    expect(phase(container)).toBeNull();
    expect(mocks.dismiss).not.toHaveBeenCalled();
  });

  it('shows the error and lets the climber try again', async () => {
    refetchFindsNothing();
    mocks.connectStrava.mockResolvedValueOnce('error').mockResolvedValueOnce('connected');
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('error'));
    expect(mocks.accept).not.toHaveBeenCalled();
    mocks.refetchStatuses.mockImplementation(() => {
      mocks.status = { ...mocks.status, connected: true, status: 'active', autoSyncEnabled: true };
      return Promise.resolve({ data: [mocks.status] });
    });
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
  });

  it('carries on as connected when the refetch after an error finds an active connection', async () => {
    mocks.connectStrava.mockResolvedValue('error');
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(container.querySelector('[data-sheet="justConnected"]')?.getAttribute('data-visible')).toBe('true'),
    );
    await waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1));
  });

  it('says failed when this session’s export cannot be read, and does not upload blind', async () => {
    mocks.connectStrava.mockResolvedValue('connected');
    mocks.exportError = true;
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    expect(upload(container)).toBe('failed');
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('waits, not uploading, while the connection is not active yet', async () => {
    mocks.connectStrava.mockResolvedValue('connected');
    mocks.refetchStatuses.mockImplementation(() => {
      mocks.status = { ...mocks.status, connected: true, status: 'expired', autoSyncEnabled: true };
      return Promise.resolve({ data: [mocks.status] });
    });
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    expect(upload(container)).toBe('waiting');
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('keeps this session off Strava when the switch goes off before it sends', async () => {
    mocks.connectStrava.mockResolvedValue('connected');
    mocks.ready = false;
    const { container, rerender } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(phase(container)).toBe('connected'));
    // The sheet's switch writes the statuses cache optimistically.
    mocks.status = { ...mocks.status, autoSyncEnabled: false };
    mocks.ready = true;
    rerender(<PostSessionStravaPrompt sessionId="session-1" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(upload(container)).toBe('off');
    // Back on before leaving: it goes after all.
    mocks.status = { ...mocks.status, autoSyncEnabled: true };
    rerender(<PostSessionStravaPrompt sessionId="session-1" />);
    await waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1));
  });

  it('goes back to the offer when the climber cancels the login', async () => {
    refetchFindsNothing();
    mocks.connectStrava.mockResolvedValue('cancelled');
    const { container } = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(container, 'connect');
    await waitFor(() => expect(mocks.connectStrava).toHaveBeenCalled());
    await waitFor(() => expect(phase(container)).toBe('offer'));
    expect(mocks.dismiss).not.toHaveBeenCalled();
  });

  it('records Not now and Don’t ask again', () => {
    const first = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(first.container, 'not-now');
    expect(mocks.dismiss).toHaveBeenLastCalledWith('once');
    expect(phase(first.container)).toBeNull();
    first.unmount();
    const second = render(<PostSessionStravaPrompt sessionId="session-1" />);
    click(second.container, 'never');
    expect(mocks.dismiss).toHaveBeenLastCalledWith('forever');
  });
});
