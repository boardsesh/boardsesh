// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import type { GymCardModel } from '@boardsesh/gym-finder';

type ListProps = {
  data: readonly GymCardModel['boards'][number][];
  renderItem: (info: { item: GymCardModel['boards'][number]; index: number }) => ReactElement;
  keyExtractor: (item: GymCardModel['boards'][number]) => string;
  ListHeaderComponent: ReactElement;
  ListFooterComponent: ReactElement;
  scrollEnabled?: boolean;
  testID?: string;
};
const lists = vi.hoisted(() => [] as ListProps[]);

vi.mock('react-native', () => ({
  Linking: { openURL: vi.fn() },
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('@shopify/flash-list', () => ({
  // Renders what the real list would: header, each row by renderItem, footer.
  FlashList: (props: ListProps) => {
    lists.push(props);
    return createElement(
      'section',
      { 'data-testid': props.testID },
      props.ListHeaderComponent,
      props.data.map((item, index) =>
        createElement('article', { key: props.keyExtractor(item) }, props.renderItem({ item, index })),
      ),
      props.ListFooterComponent,
    );
  },
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ onPress, accessibilityLabel }: { onPress: () => void; accessibilityLabel: string }) =>
    createElement('button', { onClick: onPress }, accessibilityLabel),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress }: { children?: ReactNode; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, children),
}));
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({
    leading,
    primary,
  }: {
    leading: ReactNode;
    primary?: { title: string; onPress: () => void; accessibilityLabel?: string };
  }) =>
    createElement(
      'div',
      null,
      leading,
      primary
        ? createElement('button', { onClick: primary.onPress }, primary.accessibilityLabel ?? primary.title)
        : null,
    ),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#888', tertiaryLabel: '#666', accent: '#97f' } }),
}));
vi.mock('../../../lib/open-url', () => ({ openExternalUrl: vi.fn() }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 } }));
vi.mock('../GymBadge', () => ({ GymBadge: () => null }));

import { GymPlaceCardView } from '../GymPlaceCardView';

const copy = {
  render: (ref: { key: string }) => ref.key,
  renderLine: (segments: readonly ({ text: string } | { key: string })[]) =>
    segments.map((segment) => ('text' in segment ? segment.text : segment.key)).join(' · '),
  locale: 'en-GB',
};

function board(index: number): GymCardModel['boards'][number] {
  return {
    key: `board-${index}`,
    boardUuid: `uuid-${index}`,
    line: { boardType: 'kilter', label: `Kilter ${index}`, confirmed: true, qualifiers: [], count: 1 },
    provenance: { key: 'card.sourceListing' },
  } as GymCardModel['boards'][number];
}

const model = {
  key: 'summit',
  name: 'Summit',
  logoUrl: null,
  letters: 'K',
  family: 'kilter',
  subtitle: [],
  listing: { key: 'card.unclaimed' },
  boardsHeading: { key: 'card.boards' },
  boards: Array.from({ length: 12 }, (_, index) => board(index)),
  boardsNotice: null,
  directionsTo: null,
  approximateNotice: null,
  website: { url: 'https://summit.test', label: 'summit.test' },
  claim: { key: 'card.claim' },
} as GymCardModel;

describe('GymPlaceCardView', () => {
  it('lists the boards in a FlashList, with the card above and the links below them', () => {
    const onUse = vi.fn();
    const { getByTestId, getByText } = render(
      <GymPlaceCardView
        model={model}
        copy={copy}
        usableBoards={new Set(['uuid-3'])}
        onClose={vi.fn()}
        onUse={onUse}
        onSeeGym={vi.fn()}
        onClaim={vi.fn()}
        testID="gym-place-card-summit"
      />,
    );
    const list = lists.at(-1);
    expect(list?.data).toBe(model.boards);
    expect(list?.keyExtractor(model.boards[5])).toBe('board-5');
    expect(list?.scrollEnabled).toBe(true);
    const text = getByTestId('gym-place-card-summit').textContent ?? '';
    expect(text.indexOf('Summit')).toBeLessThan(text.indexOf('Kilter 0'));
    expect(text.indexOf('Kilter 11')).toBeLessThan(text.indexOf('card.website'));
    // [Use] only on the board that can be picked.
    fireEvent.click(getByText('action.use Kilter 3'));
    expect(onUse).toHaveBeenCalledWith('uuid-3');
    expect(text.match(/action\.use/g)).toHaveLength(1);
  });
});
