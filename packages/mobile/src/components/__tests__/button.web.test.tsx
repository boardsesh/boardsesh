// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const paperProps = vi.hoisted(() => ({ last: null as null | { buttonColor?: string; textColor?: string } }));

vi.mock('react-native', () => ({
  Platform: { OS: 'web', select: (options: { default?: unknown }) => options.default },
  PlatformColor: (name: string) => name,
  StyleSheet: { create: (styles: unknown) => styles, flatten: (style: unknown) => style },
}));
vi.mock('react-native-paper', () => ({
  MD3LightTheme: { dark: false, colors: { elevation: {} } },
  MD3DarkTheme: { dark: true, colors: { elevation: {} } },
  Button: (props: { buttonColor?: string; textColor?: string }) => {
    paperProps.last = props;
    return null;
  },
}));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticLight: vi.fn() }));
vi.mock('../../providers/theme-provider', async () => {
  const { makeThemeMock } = await import('../../test/theme-mock');
  const theme = makeThemeMock({ variant: 'material', colorScheme: 'dark' });
  return { useTheme: () => theme };
});

import { Button } from '../Button.web';

afterEach(() => {
  cleanup();
  paperProps.last = null;
});

describe('web destructive button', () => {
  // White on the dark error fill is 2.77:1; `onError` is the ink made for it.
  it.each(['filled', 'tonal'] as const)('inks a %s one with onError', (variant) => {
    render(<Button title="Stop" variant={variant} role="destructive" onPress={vi.fn()} />);

    expect(paperProps.last).toMatchObject({ buttonColor: '#F87171', textColor: '#1B1B1B' });
  });
});
