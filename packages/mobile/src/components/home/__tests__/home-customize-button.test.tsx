// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { flattenStyle } from '../../../../test/flatten-style';
import { layOutRendered } from '../../../../test/yoga-rendered-layout';

type Box = { style?: unknown; children?: ReactNode; testID?: string; onPress?: () => void; numberOfLines?: number };
function draw(tag: string, { style, children, testID, onPress, numberOfLines }: Box) {
  const attributes = { 'data-style': JSON.stringify(flattenStyle(style)), 'data-testid': testID, onClick: onPress };
  return createElement(tag, { ...attributes, 'data-lines': numberOfLines }, children);
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => "Personnaliser l'accueil" }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: 'liquidGlass', brandColors: { primary: 'violet' } }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: (props: Box) => draw('button', props) }));
vi.mock('../../Text', () => ({ Text: (props: Box) => draw('span', props) }));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i') }));

import { HomeCustomizeButton } from '../HomeCustomizeButton';

it('keeps a label that is too long for the phone inside the content inset, on as many lines as it takes', () => {
  const onPress = vi.fn();
  const { container } = render(<HomeCustomizeButton onPress={onPress} />);
  const label = screen.getByText("Personnaliser l'accueil");
  const { boxOf, free } = layOutRendered(container, 402, (element) => {
    if (element.tagName === 'I') {
      return { width: 45, height: 45 };
    }
    return element.tagName === 'SPAN' ? { width: 480, height: 52 } : null;
  });
  const { left } = boxOf(container.querySelector('i') as Element);
  const { right } = boxOf(label);
  free();
  expect(left).toBe(16);
  expect(right).toBeLessThanOrEqual(402 - 16);
  expect(label.getAttribute('data-lines')).toBeNull();
  fireEvent.click(screen.getByTestId('home-customize'));
  expect(onPress).toHaveBeenCalledOnce();
});
