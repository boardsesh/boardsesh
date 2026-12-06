// @vitest-environment jsdom
//
// The Discover ladder against the shipped en-US catalog: Boardsesh's lists as
// the first rung, above the count line, and layout names joined by the
// translated pair templates (Hermes has no Intl.ListFormat).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import playlistsCatalog from '@boardsesh/i18n/locales/en-US/playlists.json';
import type { DiscoverLadder } from '../../../lib/discover/discover-ladder';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));

function lookup(key: string): string | undefined {
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
      playlistsCatalog,
    );
  return typeof value === 'string' ? value : undefined;
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string | number>) => {
      const count = params?.count;
      const template =
        (typeof count === 'number' ? lookup(`${key}_${count === 1 ? 'one' : 'other'}`) : undefined) ?? lookup(key);
      if (!template) return key;
      return template.replace(/\{\{(\w+)(?:, number)?\}\}/g, (placeholder, name: string) =>
        String(params?.[name] ?? placeholder),
      );
    },
  }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 } }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#999' } }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('p', null, children) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Card', () => ({ Card: ({ children }: Children) => createElement('section', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../SectionHeader', () => ({
  SectionHeader: ({ title }: { title: string }) => createElement('h2', null, title),
}));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Children) => createElement('ul', null, children),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, subtitle }: { title: string; subtitle?: string }) =>
    createElement('li', null, createElement('strong', null, title), createElement('span', null, subtitle)),
}));

import { DiscoverScopeLadder } from '../DiscoverScopeLadder';

afterEach(cleanup);

const LAYOUT_NAMES: Record<number, string> = { 2: 'MoonBoard 2016', 4: 'MoonBoard 2024' };

function renderLadder(ladder: DiscoverLadder, madeByBoardseshShelf?: ReactNode) {
  return render(
    <DiscoverScopeLadder
      ladder={ladder}
      brandLabel="MoonBoard"
      boardTypeIsMoonBoard
      layoutName={(layoutId) => LAYOUT_NAMES[layoutId] ?? `Layout ${layoutId}`}
      onWiden={vi.fn()}
      onMakePublic={vi.fn()}
      madeByBoardseshShelf={madeByBoardseshShelf}
    />,
  );
}

const LADDER: DiscoverLadder = { count: 1, privatePlaylistCount: 0, widen: [], showSetters: true };

describe('DiscoverScopeLadder', () => {
  it("puts Boardsesh's lists first, above the count line", () => {
    const { container } = renderLadder(
      LADDER,
      createElement('section', { 'data-made': 'yes' }, 'Made by Boardsesh for MoonBoard 2024'),
    );
    const text = container.textContent ?? '';
    expect(text.indexOf('Made by Boardsesh for MoonBoard 2024')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('Made by Boardsesh for MoonBoard 2024')).toBeLessThan(
      text.indexOf('1 public playlist here so far.'),
    );
  });

  it('shows the count line alone when Boardsesh has no lists here', () => {
    const { container } = renderLadder(LADDER);
    expect(container.querySelector('[data-made]')).toBeNull();
    expect(container.textContent).toContain('1 public playlist here so far.');
  });

  it('joins two other layouts with the translated pair', () => {
    const { getByText } = renderLadder({
      ...LADDER,
      widen: [{ target: 'brand', layoutIds: [2, 4], moreLayouts: 0 }],
    });
    expect(getByText('On MoonBoard 2016 and MoonBoard 2024')).toBeTruthy();
  });

  it('keeps the series join when more layouts follow', () => {
    const { getByText } = renderLadder({
      ...LADDER,
      widen: [{ target: 'brand', layoutIds: [2, 4], moreLayouts: 2 }],
    });
    expect(getByText('On MoonBoard 2016, MoonBoard 2024 and 2 more')).toBeTruthy();
  });
});
