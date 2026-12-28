// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { STORY_PAD_CLIMBER_UP, STORY_PAD_REFUSED } from '../../../dev/fixtures/comp-console';
import type { JudgePadModel } from '../../../lib/comps/comp-judge-pad-model';

type Children = { children?: ReactNode };
type Styled = Children & { style?: unknown; testID?: string };

// Flattens a style prop so a test can read the spacing a view was given.
function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flatten));
  }
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

const device = vi.hoisted(() => ({ fontScale: 1, snackbarBottom: 0 }));
vi.mock('react-native', () => ({
  View: ({ children, style, testID }: Styled) =>
    createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => ({ fontScale: device.fontScale }),
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data: unknown[];
    renderItem: (info: { item: unknown }) => ReactElement;
    ListHeaderComponent: ReactElement;
    ListEmptyComponent: ReactElement;
  }) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      data.length > 0 ? data.map((item) => renderItem({ item })) : ListEmptyComponent,
    ),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16 } }));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../BottomActionBar', () => ({ BottomActionBar: () => null }));
vi.mock('../../bottom-action-metrics', () => ({
  bottomActionRowHeight: (fontScale: number, actionCount: number) => (fontScale >= 1.3 ? 50 * actionCount : 50),
}));
vi.mock('../../UndoSnackbar', () => ({
  UndoSnackbar: ({ bottom }: { bottom: number }) => {
    device.snackbarBottom = bottom;
    return null;
  },
}));
vi.mock('../../ShelfHeader', () => ({
  SHELF_HEADER_CONTENT_GAP: 8,
  SHELF_SECTION_GAP: 28,
  ShelfHeader: ({ title }: { title: string }) => createElement('h2', null, title),
}));
vi.mock('../../gym-page/InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children, separatorInset }: Children & { separatorInset: string }) =>
    createElement('li', { 'data-separator-inset': separatorInset }, children),
}));
vi.mock('../JudgePadParts', () => ({
  TapRow: ({ row }: { row: { id: string } }) => createElement('span', null, row.id),
  UpNextList: () => null,
  UpNowCard: () => null,
  WaitingBanner: () => null,
}));
vi.mock('../JudgePadRefusals', () => ({
  RefusalNotices: ({ refusals }: { refusals: { id: string }[] }) =>
    createElement('output', { 'data-testid': 'refusals' }, refusals.map((refusal) => refusal.id).join(',')),
}));

vi.mock('../CompNotices', () => ({
  CompNotices: ({
    notices,
    onDismiss,
    testID,
  }: {
    notices: { id: string; line: string }[];
    onDismiss: (id: string) => void;
    testID?: string;
  }) =>
    notices.length === 0
      ? null
      : createElement(
          'output',
          { 'data-testid': testID },
          notices.map((notice) =>
            createElement(
              'button',
              { key: notice.id, type: 'button', onClick: () => onDismiss(notice.id) },
              notice.line,
            ),
          ),
        ),
}));

import { JudgePadView, type JudgePadViewProps } from '../JudgePadView';

afterEach(() => {
  cleanup();
  device.fontScale = 1;
});

function renderPad(model: JudgePadModel, overrides: Partial<JudgePadViewProps> = {}) {
  const noop = vi.fn();
  return render(
    createElement(JudgePadView, {
      model,
      waitingCount: 0,
      blocked: false,
      signedIn: true,
      undoNotice: null,
      onFell: noop,
      onSent: noop,
      onWithdraw: noop,
      onUndoTap: noop,
      onUndoNotice: noop,
      onDismissUndo: noop,
      onDismissRefusal: noop,
      onRetry: noop,
      onDiscard: noop,
      ...overrides,
    }),
  );
}

describe('JudgePadView', () => {
  it('heads the taps with a shelf header, 28pt after the pad and 8pt above the list', () => {
    renderPad(STORY_PAD_CLIMBER_UP);
    expect(screen.getByRole('heading', { name: 'pad.yourTaps' })).toBeTruthy();
    const header = JSON.parse(screen.getByTestId('judge-pad-taps-header').dataset.style ?? '{}');
    expect(header).toEqual({ paddingTop: 28, paddingBottom: 8 });
  });

  it('starts every row’s separator at the gutter, where the row’s text starts', () => {
    const { container } = renderPad(STORY_PAD_CLIMBER_UP);
    const insets = [...container.querySelectorAll('li')].map((cell) => cell.dataset.separatorInset);
    expect(insets).toEqual(['gutter', 'gutter', 'gutter']);
  });

  it('keeps Undo clear of Fell and Sent, side by side and stacked at large text', () => {
    renderPad(STORY_PAD_CLIMBER_UP);
    expect(device.snackbarBottom).toBe(66);
    device.fontScale = 2;
    renderPad(STORY_PAD_CLIMBER_UP);
    expect(device.snackbarBottom).toBe(116);
  });

  it('puts the refused taps at the top of the pad', () => {
    renderPad(STORY_PAD_REFUSED);
    expect(screen.getByTestId('refusals').textContent).toBe('story-tap-8,story-tap-7');
  });

  it('shows a Next climb someone else beat on the same notice card, with Dismiss', () => {
    const onDismissControlNotice = vi.fn();
    renderPad(STORY_PAD_CLIMBER_UP, {
      controlNotice: { id: 'control-1', line: 'console.conflict' },
      onDismissControlNotice,
    });
    fireEvent.click(screen.getByText('console.conflict'));
    expect(screen.getByTestId('judge-pad-control-notice')).toBeTruthy();
    expect(onDismissControlNotice).toHaveBeenCalledTimes(1);
  });
});
