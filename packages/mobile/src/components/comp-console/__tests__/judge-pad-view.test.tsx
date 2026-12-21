// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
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

vi.mock('react-native', () => ({
  View: ({ children, style, testID }: Styled) =>
    createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => ({ fontScale: 1 }),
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
vi.mock('../../bottom-action-metrics', () => ({ bottomActionHeight: () => 50 }));
vi.mock('../../UndoSnackbar', () => ({ UndoSnackbar: () => null }));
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
  climbLabel: () => 'climb',
  padName: () => 'name',
}));
vi.mock('../JudgePadRefusals', () => ({
  RefusalNotices: ({ refusals }: { refusals: { id: string }[] }) =>
    createElement('output', { 'data-testid': 'refusals' }, refusals.map((refusal) => refusal.id).join(',')),
}));

import { JudgePadView } from '../JudgePadView';

afterEach(cleanup);

function renderPad(model: JudgePadModel) {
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

  it('puts the refused taps at the top of the pad', () => {
    renderPad(STORY_PAD_REFUSED);
    expect(screen.getByTestId('refusals').textContent).toBe('story-tap-8,story-tap-7');
  });
});
