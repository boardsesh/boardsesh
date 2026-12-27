// @vitest-environment jsdom
// What the bar hands to its row and its title. How those two draw it is in their own tests.
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

const handed = vi.hoisted(() => ({ trailing: undefined as unknown, subtitle: undefined as string | undefined }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', Version: '26.1', select: (options: { ios?: unknown }) => options.ios },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', async () => {
  const theme = (await import('../../test/theme-mock')).makeThemeMock();
  return { useTheme: () => theme };
});
vi.mock('../SheetTopBarLayout', () => ({
  SheetTopBarLayout: ({ center, trailing }: { center: ReactNode; trailing: ReactNode }) => {
    handed.trailing = trailing;
    return center;
  },
}));
vi.mock('../SheetTopBarTitle', () => ({
  SheetTopBarTitle: ({ subtitle }: { subtitle?: string }) => {
    handed.subtitle = subtitle;
    return null;
  },
}));
vi.mock('../LargeContentViewer', () => ({ LargeContentViewer: () => null }));
vi.mock('../Text', () => ({ Text: () => null }));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../TopBarConfirmGlyph', () => ({ TopBarConfirmGlyph: () => null }));

import { SheetTopBar } from '../SheetTopBar';

it('hands the second line to the title', () => {
  render(<SheetTopBar title="3 selected" subtitle="2 attempts stay private" />);
  expect(handed.subtitle).toBe('2 attempts stay private');
});

it('leaves the trailing side empty without an action there, so that a long title can use it', () => {
  const { rerender } = render(<SheetTopBar title="Invite to this session" />);
  expect(handed.trailing).toBeNull();
  rerender(<SheetTopBar title="Invite to this session" trailingAccessory="?" />);
  expect(handed.trailing).not.toBeNull();
  rerender(<SheetTopBar title="Invite to this session" trailing={{ label: 'Save', onPress: vi.fn() }} />);
  expect(handed.trailing).not.toBeNull();
});
