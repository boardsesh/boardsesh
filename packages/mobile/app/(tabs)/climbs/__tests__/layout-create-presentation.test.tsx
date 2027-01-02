// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// How New climb is presented. A focused, full-height modal task (HIG
// "Modality"): full screen on iPhone as a root-stack transparentModal, the
// native editing card on iPad at regular width and the Duo's inner display, an
// M3 full-screen dialog on Android. Never a fullScreenModal over NativeTabs
// (docs/mobile/mobile-sheets-vs-routes.md, rule 2). The tab stack's old
// `create` path only redirects to the root route.

const platform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android', isPad: false }));
const screens = vi.hoisted(() => new Map<string, Record<string, unknown>>());

vi.mock('../../../../src/components/navigation/NativeTabletContent', () => ({
  NativeTabletContent: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock('../../../../src/components/home/board-switcher/HomeBoardSwitcher', () => ({ HomeBoardSwitcher: () => null }));
vi.mock('../../../../src/hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return platform.OS;
    },
    get isPad() {
      return platform.isPad;
    },
  },
}));
vi.mock('expo-router', () => {
  const Stack = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  Stack.Screen = ({ name, options }: { name: string; options?: Record<string, unknown> }) => {
    screens.set(name, options ?? {});
    return null;
  };
  return { Stack };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../src/hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../../src/hooks/use-pop-to-top-on-tab-blur', () => ({ usePopToTopOnTabBlur: () => undefined }));
vi.mock('../../../../src/components/navigation/NativeTabContentInsetProbe', () => ({
  NativeTabContentInsetProbe: () => null,
}));
vi.mock('../../../../src/providers/board-art-visibility-provider', () => ({
  BoardArtVisibilityProvider: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../../src/providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryBackground: '#221A33' } }),
}));

import ClimbsLayout from '../_layout';
import {
  createClimbRouteAnimation,
  resolveCreateClimbPresentation,
} from '../../../../src/components/create-climb/create-climb-presentation';

function createOptions() {
  render(createElement(ClimbsLayout));
  const options = screens.get('create');
  expect(options, 'the create screen is declared').toBeTruthy();
  return options ?? {};
}

beforeEach(() => {
  screens.clear();
  platform.OS = 'ios';
  platform.isPad = false;
});
afterEach(cleanup);

describe('the old New climb path in the climbs tab', () => {
  it('is a plain, headerless redirect, never a modal over the tab bar', () => {
    const options = createOptions();
    expect(options.headerShown).toBe(false);
    expect(options).not.toHaveProperty('presentation');
    expect(options.animation).toBe('none');
  });
});

describe('the New climb root route presentation', () => {
  const iPhone = { platformOS: 'ios' as const, isPad: false, width: 402, height: 874, screenShortSide: 402 };
  const iPad = { platformOS: 'ios' as const, isPad: true, width: 1032, height: 1376, screenShortSide: 1032 };

  it('is full screen on an iPhone', () => {
    expect(resolveCreateClimbPresentation(iPhone)).toBe('fullScreen');
    expect(createClimbRouteAnimation('fullScreen')).toEqual({ animation: 'slide_from_bottom' });
  });

  it('keeps the native editing card on an iPad at regular width, with the system animation', () => {
    expect(resolveCreateClimbPresentation(iPad)).toBe('card');
    expect(createClimbRouteAnimation('card')).toEqual({});
  });

  it('goes full screen on an iPad in a narrow split, by size class rather than device model', () => {
    expect(resolveCreateClimbPresentation({ ...iPad, width: 375 })).toBe('fullScreen');
  });

  it('stays the full-screen dialog on Android, sliding up', () => {
    expect(resolveCreateClimbPresentation({ ...iPhone, platformOS: 'android' })).toBe('androidDialog');
    expect(createClimbRouteAnimation('androidDialog')).toEqual({ animation: 'slide_from_bottom' });
  });
});
