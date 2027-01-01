// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

type ListProps = {
  data: readonly { id: string }[];
  renderItem: (row: { item: { id: string }; index: number }) => unknown;
  keyExtractor: (item: { id: string }) => string;
};
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
// Only what fits on the screen.
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, renderItem, keyExtractor }: ListProps) =>
    data.slice(0, 6).map((item, index) => <div key={keyExtractor(item)}>{renderItem({ item, index }) as null}</div>),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);

import { StillStrip } from '../StillStrip';

afterEach(cleanup);

it('draws the stills that are on the screen, and a still again only when it changes', () => {
  const draws = vi.fn();
  const Still = () => {
    draws();
    return null;
  };
  const sends = Array.from({ length: 60 }, (_, index) => ({ id: `${index}`, name: `C${index}`, still: <Still /> }));
  const strip = (out: string) => (
    <StillStrip sends={sends} isTicked={(id) => id !== out} canToggle={() => true} onToggle={() => {}} />
  );
  const view = render(strip(''));
  expect(screen.getAllByRole('togglebutton').length).toBe(6);
  view.rerender(strip('1'));
  expect(screen.getByRole('togglebutton', { name: 'C1' }).getAttribute('aria-checked')).toBe('false');
  expect(draws).toHaveBeenCalledTimes(6);
});
