// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  reportError: vi.fn(),
  flags: {} as Record<string, unknown>,
  credentials: undefined as { boardType: string }[] | undefined,
  credentialsEnabled: undefined as boolean | undefined,
  moonBoard: undefined as { linked: boolean; import: unknown; importOpen: boolean } | undefined,
  moonBoardEnabled: undefined as boolean | undefined,
  activeBoard: undefined as { boardType: string } | undefined,
  seenTip: vi.fn((_key: string) => Promise.resolve(false)),
  dismiss: vi.fn(() => Promise.resolve()),
  shown: vi.fn(),
  tapped: vi.fn(),
  hidden: vi.fn(),
}));

vi.mock('expo-router', () => ({ router: { push: mocks.push } }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: mocks.reportError }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => mocks.flags[key],
}));
vi.mock('../../../lib/integrations/use-board-account-credentials', () => ({
  useBoardAccountCredentials: (enabled?: boolean) => {
    mocks.credentialsEnabled = enabled;
    return { data: mocks.credentials };
  },
}));
vi.mock('../../../lib/moonboard-import/use-moonboard-import-status', () => ({
  useMoonBoardImportStatus: ({ enabled }: { enabled: boolean }) => {
    mocks.moonBoardEnabled = enabled;
    return { data: mocks.moonBoard };
  },
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: mocks.activeBoard }),
}));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  dismissLogbookImportCard: mocks.dismiss,
  hasSeenTip: mocks.seenTip,
}));
vi.mock('../../../lib/logbook-import/logbook-import-analytics', () => ({
  trackLogbookImportCardShown: mocks.shown,
  trackLogbookImportCardTapped: mocks.tapped,
  trackLogbookImportCardHidden: mocks.hidden,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { boardName?: string }) => (opts?.boardName != null ? `${key}:${opts.boardName}` : key),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#888', tertiaryLabel: '#aaa' } }),
}));

vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 4: 16 } }));

type ElementProps = { children?: ReactNode; testID?: string };
vi.mock('react-native', () => ({
  View: ({ children, testID }: ElementProps) => createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../Text', () => ({ Text: ({ children }: ElementProps) => createElement('span', {}, children) }));
vi.mock('../../Icon', () => ({ Icon: () => createElement('span', {}) }));
vi.mock('../../Card', () => ({
  Card: ({ children, onPress }: ElementProps & { onPress?: () => void }) =>
    createElement('div', { 'data-testid': 'card', onClick: onPress }, children),
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ onPress, testID }: { onPress: () => void; testID?: string }) =>
    createElement('button', {
      'data-testid': testID,
      onClick: (event: Event) => {
        event.stopPropagation();
        onPress();
      },
    }),
}));
vi.mock('../../boards/BoardThumbnail', () => ({
  BoardThumbnail: () => createElement('span', { 'data-testid': 'board-art' }),
  BoardThumbnailView: () => createElement('span', { 'data-testid': 'board-glyph' }),
}));

import { LogbookImportCard } from '../LogbookImportCard';

const KILTER_LAYOUTS = [
  { boardType: 'tension', count: 2 },
  { boardType: 'kilter', count: 4 },
].map((layout, index) => ({
  ...layout,
  layoutKey: `${layout.boardType}-${index}`,
  layoutId: index,
  displayName: layout.boardType,
  grades: {},
  percentage: 50,
  hardestSend: null,
}));

const renderCard = (viewerIsOwner = true, layouts = KILTER_LAYOUTS) =>
  render(<LogbookImportCard viewerIsOwner={viewerIsOwner} layouts={layouts} />);
const card = (root: HTMLElement) => root.querySelector('[data-testid="logbook-import-card"]');

describe('LogbookImportCard', () => {
  beforeEach(() => {
    mocks.push.mockReset();
    mocks.reportError.mockReset();
    mocks.dismiss.mockReset().mockResolvedValue(undefined);
    mocks.seenTip.mockReset().mockResolvedValue(false);
    mocks.shown.mockReset();
    mocks.tapped.mockReset();
    mocks.hidden.mockReset();
    mocks.flags = { 'logbook-import-onboarding': true };
    mocks.credentials = [];
    mocks.moonBoard = { linked: false, import: null, importOpen: true };
    mocks.activeBoard = { boardType: 'tension' };
    mocks.credentialsEnabled = undefined;
    mocks.moonBoardEnabled = undefined;
  });

  it('names the board the climber has the most climbs on', async () => {
    const { container } = renderCard();
    await waitFor(() => expect(card(container)).not.toBeNull());
    expect(container.textContent).toContain('mobile.logbookImport.title:Kilter');
    expect(mocks.moonBoardEnabled).toBe(true);
  });

  it('opens the import for that board from a tap anywhere on the card', async () => {
    const { container, getByTestId } = renderCard();
    await waitFor(() => expect(card(container)).not.toBeNull());
    fireEvent.click(getByTestId('card'));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/import-logbook',
      params: { board: 'kilter', entry: 'progress_card' },
    });
  });

  it('shows the climber’s own board art only when it is the board being offered', async () => {
    const { container, queryByTestId } = renderCard();
    await waitFor(() => expect(card(container)).not.toBeNull());
    expect(queryByTestId('board-glyph')).not.toBeNull();
    mocks.activeBoard = { boardType: 'kilter' };
    const second = renderCard();
    await waitFor(() => expect(second.queryByTestId('board-art')).not.toBeNull());
  });

  it('falls back to the active board when no climbs are counted yet', async () => {
    const { container } = renderCard(true, []);
    await waitFor(() => expect(card(container)).not.toBeNull());
    expect(container.textContent).toContain('mobile.logbookImport.title:Tension');
  });

  it('shows nothing with the flag off and asks the server nothing', async () => {
    mocks.flags = {};
    const { container } = renderCard();
    await act(async () => {});
    expect(card(container)).toBeNull();
    expect(mocks.credentialsEnabled).toBe(false);
    expect(mocks.moonBoardEnabled).toBe(false);
    expect(mocks.seenTip).not.toHaveBeenCalled();
  });

  it('never shows on another climber’s profile', async () => {
    const { container } = renderCard(false);
    await act(async () => {});
    expect(card(container)).toBeNull();
    expect(mocks.credentialsEnabled).toBe(false);
  });

  it('stays hidden for a climber with a linked account', async () => {
    mocks.credentials = [{ boardType: 'kilter' }];
    const { container } = renderCard();
    await act(async () => {});
    expect(card(container)).toBeNull();
    expect(mocks.moonBoardEnabled).toBe(false);
  });

  it('stays hidden once a MoonBoard import exists', async () => {
    mocks.moonBoard = { linked: false, import: { status: 'complete' }, importOpen: true };
    const { container } = renderCard();
    await act(async () => {});
    expect(card(container)).toBeNull();
  });

  it('stays hidden for a MoonBoard main board while MoonBoard imports are closed', async () => {
    mocks.moonBoard = { linked: false, import: null, importOpen: false };
    const moonBoardLayouts = KILTER_LAYOUTS.map((layout) => ({ ...layout, boardType: 'moonboard' }));
    const { container } = renderCard(true, moonBoardLayouts);
    await act(async () => {});
    expect(card(container)).toBeNull();
  });

  it('stays hidden when the main board has no import path', async () => {
    const woods = KILTER_LAYOUTS.map((layout) => ({ ...layout, boardType: 'woods' }));
    const { container } = renderCard(true, woods);
    await act(async () => {});
    expect(card(container)).toBeNull();
  });

  it('dismisses on ✕ without opening the import, and persists the choice', async () => {
    const { container, getByTestId } = renderCard();
    await waitFor(() => expect(card(container)).not.toBeNull());
    fireEvent.click(getByTestId('logbook-import-card-dismiss'));
    expect(card(container)).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.dismiss).toHaveBeenCalledOnce();
  });

  it('stays dismissed after a restart', async () => {
    mocks.seenTip.mockResolvedValue(true);
    const { container } = renderCard();
    await act(async () => {});
    expect(mocks.seenTip).toHaveBeenCalledWith('logbook_import_card_dismissed');
    expect(card(container)).toBeNull();
    expect(mocks.moonBoardEnabled).toBe(false);
  });

  it('keeps the card dismissed and reports a failed write', async () => {
    const failure = new Error('SecureStore write failed');
    mocks.dismiss.mockRejectedValue(failure);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { container, getByTestId } = renderCard();
      await waitFor(() => expect(card(container)).not.toBeNull());
      fireEvent.click(getByTestId('logbook-import-card-dismiss'));
      await act(async () => {});
      expect(mocks.reportError).toHaveBeenCalledExactlyOnceWith(failure);
      expect(card(container)).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  describe('analytics', () => {
    it('counts the card as shown for its board, and a tap as tapped', async () => {
      const { container, getByTestId } = renderCard();
      await waitFor(() => expect(card(container)).not.toBeNull());
      // The shown event comes from an effect that can land after the card's first paint under CI load.
      await waitFor(() => expect(mocks.shown).toHaveBeenCalledWith('progress', 'kilter', null));
      fireEvent.click(getByTestId('card'));
      expect(mocks.tapped).toHaveBeenCalledExactlyOnceWith('progress', 'kilter');
      expect(mocks.hidden).not.toHaveBeenCalled();
    });

    it('counts the ✕ as hidden, not as a tap', async () => {
      const { container, getByTestId } = renderCard();
      await waitFor(() => expect(card(container)).not.toBeNull());
      fireEvent.click(getByTestId('logbook-import-card-dismiss'));
      expect(mocks.hidden).toHaveBeenCalledExactlyOnceWith('progress', 'kilter');
      expect(mocks.tapped).not.toHaveBeenCalled();
    });

    it('sends nothing with the flag off or on someone else’s profile', async () => {
      mocks.flags = {};
      renderCard();
      renderCard(false);
      mocks.flags = { 'logbook-import-onboarding': true };
      renderCard(false);
      await act(async () => {});
      expect(mocks.shown).not.toHaveBeenCalled();
    });
  });
});
