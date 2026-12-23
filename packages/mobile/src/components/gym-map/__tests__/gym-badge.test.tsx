// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('expo-image', () => ({
  Image: ({ source, onError }: { source: { uri: string }; onError: () => void }) =>
    createElement('img', { src: source.uri, onError }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { tertiaryGroupedBackground: '#222' } }),
}));

import { GymBadge } from '../GymBadge';

describe('GymBadge', () => {
  it('shows the board letters without a logo', () => {
    const { container } = render(<GymBadge letters="KT" family="kilter" size={32} />);
    expect(container.textContent).toBe('KT');
    expect(container.querySelector('img')).toBeNull();
  });

  it('draws the logo over the letters, and drops it when it fails to load', () => {
    const { container } = render(<GymBadge letters="M" family="moonboard" logoUrl="https://x.test/l.png" size={48} />);
    const logo = container.querySelector('img');
    expect(logo?.getAttribute('src')).toBe('https://x.test/l.png');
    act(() => {
      logo?.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('M');
  });
});
