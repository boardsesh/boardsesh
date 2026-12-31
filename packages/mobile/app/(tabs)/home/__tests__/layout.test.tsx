// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type Children = { children?: ReactNode };
type ScreenOptions = { title?: string; headerShown?: boolean; headerLargeTitle?: boolean; headerTitleStyle?: unknown };

const screens = vi.hoisted(() => ({ options: new Map<string, unknown>() }));
const header = vi.hoisted(() => ({ native: true }));
const hiddenTitle = vi.hoisted(() => ({ color: 'transparent' }));

vi.mock('expo-router', () => {
  const Stack = ({ children }: Children) => createElement('div', null, children);
  Stack.Screen = (props: { name: string; options?: ScreenOptions }) => {
    screens.options.set(props.name, props.options);
    return null;
  };
  return { Stack };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../src/hooks/use-native-root-header', () => ({ useNativeRootHeader: () => header.native }));
vi.mock('../../../../src/hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../../src/components/chrome/hidden-header-title', () => ({ HIDDEN_HEADER_TITLE_STYLE: hiddenTitle }));
vi.mock('../../../../src/components/navigation/NativeTabletContent', () => ({
  NativeTabletContent: ({ children }: Children) => children,
}));
vi.mock('../../../../src/components/navigation/NativeTabContentInsetProbe', () => ({
  NativeTabContentInsetProbe: () => null,
}));
vi.mock('../../../../src/providers/board-art-visibility-provider', () => ({
  BoardArtVisibilityProvider: ({ children }: Children) => children,
}));

import HomeLayout from '../_layout';

const indexOptions = () => screens.options.get('index') as ScreenOptions;

describe('Home header title', () => {
  beforeEach(() => screens.options.clear());
  afterEach(cleanup);

  it('draws no title on the native header, and keeps it for the back menu', () => {
    header.native = true;
    render(createElement(HomeLayout));
    expect(indexOptions()).toMatchObject({
      title: 'mobile.nav.home',
      headerShown: true,
      headerLargeTitle: false,
      headerTitleStyle: hiddenTitle,
    });
  });

  it('shows no header where the app draws its own bar', () => {
    header.native = false;
    render(createElement(HomeLayout));
    expect(indexOptions()).toMatchObject({ title: 'mobile.nav.home', headerShown: false, headerLargeTitle: false });
    expect(indexOptions().headerTitleStyle).toBeUndefined();
  });
});
