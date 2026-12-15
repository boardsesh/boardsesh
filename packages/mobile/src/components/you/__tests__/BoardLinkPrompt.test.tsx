// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  reportError: vi.fn(),
  credentials: undefined as { boardType: string }[] | undefined,
  activeBoard: undefined as { boardType: string } | undefined,
  seenTip: vi.fn(() => Promise.resolve(false)),
  markTipSeen: vi.fn(() => Promise.resolve()),
  credentialsEnabled: undefined as boolean | undefined,
  logbookImportEnabled: false,
}));

vi.mock('expo-router', () => ({ router: { push: mocks.push } }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: mocks.reportError }));

vi.mock('../../../lib/integrations/use-board-account-credentials', () => ({
  useBoardAccountCredentials: (enabled?: boolean) => {
    mocks.credentialsEnabled = enabled;
    return { data: mocks.credentials };
  },
}));

vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: mocks.activeBoard }),
}));

vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => mocks.logbookImportEnabled,
}));

vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  dismissLinkEmptyPrompt: mocks.markTipSeen,
  hasSeenTip: mocks.seenTip,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { boardName?: string }) => (opts?.boardName != null ? `${key}:${opts.boardName}` : key),
  }),
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { secondaryBackground: '#fff', secondaryLabel: '#888' },
    brandColors: { primary: '#6D28D9' },
  }),
}));

vi.mock('../../../theme/tokens', () => ({
  spacing: { 2: 8, 4: 16 },
  borderRadius: { lg: 12 },
}));

type RNProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: RNProps) => createElement('div', {}, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }),
}));

vi.mock('../../Text', () => ({ Text: ({ children }: RNProps) => createElement('span', {}, children) }));
vi.mock('../../Icon', () => ({ Icon: () => createElement('span', {}) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress?: () => void }) =>
    createElement('button', { 'data-button': title, onClick: onPress }),
}));

import { BoardLinkPrompt } from '../BoardLinkPrompt';

const button = (root: HTMLElement, title: string) =>
  root.querySelector(`[data-button="${title}"]`) as HTMLButtonElement | null;

describe('BoardLinkPrompt', () => {
  beforeEach(() => {
    mocks.push.mockReset();
    mocks.reportError.mockReset();
    mocks.markTipSeen.mockReset().mockResolvedValue(undefined);
    mocks.seenTip.mockReset().mockResolvedValue(false);
    mocks.credentials = [];
    mocks.activeBoard = { boardType: 'tension' };
    mocks.credentialsEnabled = undefined;
    mocks.logbookImportEnabled = false;
  });

  it('offers to link the board the climber is actually on', async () => {
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.cta:Tension')).not.toBeNull());
    expect(container.textContent).toContain('mobile.boardLink.title:Tension');
  });

  // The bug this guards: ProgressTab renders on users/[userId] for other climbers.
  // Without the ownership gate, a stranger's empty stats would tell YOU to link
  // YOUR account.
  it('never renders on another climber’s profile', async () => {
    const { container } = render(<BoardLinkPrompt viewerIsOwner={false} hasNoSends />);
    await act(async () => {});
    expect(mocks.seenTip).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
    // And it must not even ask the server about the viewer's own accounts.
    expect(mocks.credentialsEnabled).toBe(false);
  });

  it('stays hidden once the climber has sends', async () => {
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends={false} />);
    await act(async () => {});
    expect(mocks.credentialsEnabled).toBe(false);
    expect(container.textContent).toBe('');
  });

  it('stays hidden for a climber who already linked an account', async () => {
    mocks.credentials = [{ boardType: 'tension' }];
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await act(async () => {});
    expect(mocks.seenTip).toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  // Unknown credentials cannot establish that the climber has no linked account.
  it('renders nothing while the credential read is unresolved', async () => {
    mocks.credentials = undefined;
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await act(async () => {});
    expect(mocks.seenTip).toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it('offers the import path for MoonBoard, which cannot be linked at all', async () => {
    mocks.activeBoard = { boardType: 'moonboard' };
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.moonboardCta')).not.toBeNull());
    expect(button(container, 'mobile.boardLink.cta:MoonBoard')).toBeNull();
  });

  it.each(['woods', 'spray'])('hides linking advice for a known unsupported %s board', async (boardType) => {
    mocks.activeBoard = { boardType };
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await act(async () => {});
    expect(container.textContent).toBe('');
    expect(button(container, 'mobile.boardLink.ctaGeneric')).toBeNull();
  });

  it('falls back to generic copy when no board is bound yet', async () => {
    mocks.activeBoard = undefined;
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.ctaGeneric')).not.toBeNull());
  });

  it('sends the climber to Connected apps — the screen they could not find', async () => {
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.cta:Tension')).not.toBeNull());
    fireEvent.click(button(container, 'mobile.boardLink.cta:Tension')!);
    expect(mocks.push).toHaveBeenCalledWith('/settings/integrations');
  });

  it('opens "Bring your logbook" on the climber’s board while its flag is on', async () => {
    mocks.logbookImportEnabled = true;
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.cta:Tension')).not.toBeNull());
    fireEvent.click(button(container, 'mobile.boardLink.cta:Tension')!);
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: '/import-logbook',
      params: { board: 'tension', entry: 'link_prompt' },
    });
  });

  it('opens the plain "Bring your logbook" list when no board is bound yet', async () => {
    mocks.logbookImportEnabled = true;
    mocks.activeBoard = undefined;
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.ctaGeneric')).not.toBeNull());
    fireEvent.click(button(container, 'mobile.boardLink.ctaGeneric')!);
    expect(mocks.push).toHaveBeenCalledWith({ pathname: '/import-logbook', params: { entry: 'link_prompt' } });
  });

  it('dismisses immediately and persists the choice', async () => {
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await waitFor(() => expect(button(container, 'mobile.boardLink.dismiss')).not.toBeNull());
    fireEvent.click(button(container, 'mobile.boardLink.dismiss')!);
    expect(mocks.markTipSeen).toHaveBeenCalledExactlyOnceWith();
    expect(container.textContent).toBe('');
  });

  it('keeps the card dismissed locally and reports a rejected persistence write', async () => {
    const failure = new Error('SecureStore write failed');
    mocks.markTipSeen.mockRejectedValue(failure);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
      await waitFor(() => expect(button(container, 'mobile.boardLink.dismiss')).not.toBeNull());
      fireEvent.click(button(container, 'mobile.boardLink.dismiss')!);
      expect(container.textContent).toBe('');
      await act(async () => {});
      expect(mocks.reportError).toHaveBeenCalledExactlyOnceWith(failure);
      expect(container.textContent).toBe('');
    } finally {
      warn.mockRestore();
    }
  });

  it('stays dismissed once dismissed', async () => {
    mocks.seenTip.mockResolvedValue(true);
    const { container } = render(<BoardLinkPrompt viewerIsOwner hasNoSends />);
    await act(async () => {});
    expect(mocks.seenTip).toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });
});
