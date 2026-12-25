// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import { expect, it, vi } from 'vitest';

type Slider = { value: number; onLiveChange: (next: number) => void; accessibilityLabel: string };
const { drawn } = vi.hoisted(() => ({ drawn: { slider: null as unknown } }));

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children, style }: { children?: ReactNode; style?: { direction?: string }[] }) => (
    <div dir={Array.isArray(style) ? style.find((part) => part.direction)?.direction : undefined}>{children}</div>
  ),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => `${key} ${params?.name ?? ''}` }),
}));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../story-player/story-palette', () => ({ storyColors: {} }));
vi.mock('../compare-styles', () => ({ COMPARE_TEXT_SCALE: 1 }));
vi.mock('../CompareText', () => ({ CompareText: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('../../ValueSlider', () => ({
  ValueSlider: (props: Slider) => {
    drawn.slider = props;
    return <hr />;
  },
}));

import { CompareNames } from '../CompareNames';

const slider = () => drawn.slider as Slider;

it('shows the climber whose name the slider is dragged to', () => {
  // How strongly the first video shows over the second.
  let strength = 0.75;
  const fade = {
    get: () => strength,
    set value(next: number) {
      strength = next;
    },
  } as unknown as SharedValue<number>;
  const { container } = render(
    <CompareNames mode="ghost" names={{ a: 'You', b: '@samclimbs' }} waiting={null} fade={fade} />,
  );

  // The first name stands before the slider, at its zero end, and the second after it.
  const row = container.innerHTML;
  expect(row.indexOf('You')).toBeLessThan(row.indexOf('<hr>'));
  expect(row.indexOf('<hr>')).toBeLessThan(row.indexOf('@samclimbs'));
  // Also on a phone that reads right to left, where the slider itself does not turn round.
  expect(container.firstElementChild?.getAttribute('dir')).toBe('ltr');
  expect(slider().value).toBe(0.25);
  expect(slider().accessibilityLabel).toContain('@samclimbs');

  act(() => slider().onLiveChange(0));
  expect(strength).toBe(1);
  act(() => slider().onLiveChange(1));
  expect(strength).toBe(0);
  expect(slider().value).toBe(1);
});
