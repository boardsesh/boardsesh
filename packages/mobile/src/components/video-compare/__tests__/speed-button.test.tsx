// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ StyleSheet: { create: <Styles,>(styles: Styles) => styles } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, { rate }: { rate?: number } = {}) => (rate ? `${rate}×` : key) }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../story-player/story-palette', () => ({ storyColors: {} }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: string }) => children }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ onPress, children }: { onPress: () => void; children: string }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));

import { SpeedButton } from '../SpeedButton';

afterEach(cleanup);

it('goes from normal to slower speeds, then to double and back', () => {
  function Kept() {
    const [rate, setRate] = useState(1);
    return <SpeedButton rate={rate} onRate={setRate} />;
  }
  render(<Kept />);
  const button = screen.getByRole('button');
  const shown = [button.textContent];
  for (let taps = 0; taps < 4; taps += 1) {
    fireEvent.click(button);
    shown.push(button.textContent);
  }
  expect(shown).toEqual(['1×', '0.5×', '0.25×', '2×', '1×']);
});
