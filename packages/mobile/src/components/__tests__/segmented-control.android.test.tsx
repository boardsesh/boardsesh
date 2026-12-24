// @vitest-environment jsdom
// Paper's own provider sits at the app's root and follows the phone, so the
// control has to bring its colours along to a screen that is always dark.
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type PaperColors = Record<string, string>;
const { drawnWith } = vi.hoisted(() => ({ drawnWith: vi.fn<(colors: PaperColors) => void>() }));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: object) => styles },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useColorScheme: () => 'light',
  Appearance: { setColorScheme: () => undefined },
}));
vi.mock('react-native-paper', () => ({
  MD3DarkTheme: { colors: {} },
  MD3LightTheme: { colors: {} },
  SegmentedButtons: ({ theme }: { theme: { colors: PaperColors } }) => {
    drawnWith(theme.colors);
    return null;
  },
}));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../lib/theme/document-appearance', () => ({ syncDocumentAppearance: () => undefined }));
vi.mock('../../lib/preferences/secure-store-adapter', () => ({
  secureStorePreferences: {
    get: () => Promise.resolve(null),
    set: () => Promise.resolve(),
    remove: () => Promise.resolve(),
  },
}));

import { AlwaysDark, ThemeProvider } from '../../providers/theme-provider';
import { contrastRatioHex } from '../../lib/color-contrast-oracle';
import { SegmentedControl } from '../SegmentedControl.android';

const control = (tint?: string) => (
  <SegmentedControl
    options={[
      { key: 'split', label: 'Split' },
      { key: 'ghost', label: 'Ghost' },
    ]}
    selectedKey="split"
    onSelect={() => undefined}
    tint={tint}
  />
);
const lastColors = () => drawnWith.mock.lastCall![0];

describe('SegmentedControl on Android, on a light phone', () => {
  beforeEach(() => drawnWith.mockClear());

  it('keeps the unselected label readable on a screen that is always dark', () => {
    render(
      <ThemeProvider>
        <AlwaysDark>{control()}</AlwaysDark>
      </ThemeProvider>,
    );
    expect(contrastRatioHex(lastColors().onSurface, '#0E0E0E')).toBeGreaterThan(4.5);
  });

  it('stays light everywhere else', () => {
    render(<ThemeProvider>{control()}</ThemeProvider>);
    expect(contrastRatioHex(lastColors().onSurface, '#FFFFFF')).toBeGreaterThan(4.5);
  });

  it('fills the selected segment with a tint without losing the other colours', () => {
    render(<ThemeProvider>{control('#FFD600')}</ThemeProvider>);
    expect(lastColors().secondaryContainer).toBe('#FFD600');
    expect(lastColors().onSurface).toMatch(/^#/);
  });
});
