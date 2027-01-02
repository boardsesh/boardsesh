// @vitest-environment jsdom
import { globSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, Fragment, type ReactElement, type ReactNode } from 'react';
import { buildStoryRegistry } from '../registry-core';
import type { StoryModule } from '../types';

// Every Home story module loads, and each of its stories renders without throwing: one that throws takes the story
// index with it. Native leaves (lists, menus, text, icons, board art) are stand-ins.

type Children = { children?: ReactNode };
const { passthrough, theme } = vi.hoisted(() => {
  // Any theme token the views read: a colour string when printed, an object of
  // the same kind when read deeper (`surfaces.grouped.fill`, `shadows.card`).
  const token: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === Symbol.toPrimitive) {
          return () => '#000000';
        }
        // Not a promise, so nothing awaits it.
        return key === 'then' ? undefined : token;
      },
    },
  );
  const colors = new Proxy({}, { get: () => '#808080' });
  const known: Record<string | symbol, unknown> = {
    variant: 'liquidGlass',
    isDark: true,
    systemColors: colors,
    brandColors: colors,
    surfaces: colors,
    chartColors: colors,
  };
  return {
    passthrough: ({ children }: Children) => createElement('div', null, children),
    theme: new Proxy(known, { get: (target, key) => (key in target ? target[key] : token) }),
  };
});

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: <T,>(options: { ios?: T; default?: T }) => options.ios ?? options.default },
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    flatten: (style: unknown) => style,
    hairlineWidth: 1,
    absoluteFill: {},
    absoluteFillObject: {},
  },
  View: passthrough,
  ScrollView: passthrough,
  KeyboardAvoidingView: passthrough,
  Pressable: passthrough,
  Text: passthrough,
  useWindowDimensions: () => ({ width: 430, height: 932, scale: 3, fontScale: 1 }),
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
  AccessibilityInfo: {
    announceForAccessibility: () => {},
    addEventListener: () => ({ remove: () => {} }),
    isReduceMotionEnabled: async () => false,
    isReduceTransparencyEnabled: async () => false,
  },
  ActivityIndicator: () => null,
  Animated: { View: passthrough, Value: class {}, createAnimatedComponent: () => passthrough },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove: () => {} }) },
  Dimensions: { get: () => ({ width: 430, height: 932, scale: 3, fontScale: 1 }) },
  Easing: { bezier: () => () => 0, inOut: () => () => 0, out: () => () => 0, ease: () => 0 },
  FlatList: ({ data, renderItem }: { data: unknown[]; renderItem: (info: object) => ReactElement }) =>
    createElement(
      'div',
      null,
      data.map((item, index) => createElement(Fragment, { key: index }, renderItem({ item, index }))),
    ),
  Image: Object.assign(passthrough, { getSize: () => {}, resolveAssetSource: () => ({ uri: '' }) }),
  I18nManager: { isRTL: false },
  Linking: { openURL: () => {} },
  NativeModules: {},
  PixelRatio: { get: () => 3, roundToNearestPixel: (size: number) => size },
  RefreshControl: () => null,
  TurboModuleRegistry: { get: () => null, getEnforcing: () => ({}) },
  UIManager: {},
  processColor: () => 0,
}));
vi.mock('expo-modules-core', () => {
  class Native {}
  return {
    EventEmitter: Native,
    NativeModule: Native,
    requireNativeModule: () => ({}),
    requireOptionalNativeModule: () => null,
    requireNativeViewManager: () => passthrough,
    requireNativeView: () => passthrough,
  };
});
vi.mock('expo', () => ({
  requireNativeModule: () => ({}),
  requireOptionalNativeModule: () => null,
  requireNativeView: () => passthrough,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
  I18nextProvider: passthrough,
}));
vi.mock('../use-story-sheet-visible', () => ({ useStorySheetVisible: () => true }));
// A story that draws another locale clones the app's instance.
vi.mock('../../../lib/i18n', () => ({ i18n: { cloneInstance: () => ({}) } }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data: readonly unknown[];
    renderItem: (info: { item: unknown; index: number }) => ReactElement;
    ListHeaderComponent?: ReactElement;
    ListEmptyComponent?: ReactElement;
  }) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item, index) => createElement(Fragment, { key: index }, renderItem({ item, index }))),
    ),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => theme, useOptionalTheme: () => theme }));
vi.mock('posthog-react-native', () => ({ PostHog: class {}, PostHogMaskView: passthrough }));
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: {}, statusCodes: {} }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false }) }));
vi.mock('../../../hooks/use-bottom-accessory', () => ({
  useTabChrome: () => ({ nativeTabBar: false, liquidGlassTabBar: false, nativeAccessory: false }),
  useNativeTabBar: () => false,
}));
vi.mock('../../../components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../components/ModalSheet', () => ({
  ModalSheet: ({ header, children }: Children & { header?: ReactNode }) => createElement('div', null, header, children),
}));
vi.mock('../../../components/sheet-presentation', async () => ({
  BottomSheetFlatList: (await import('react-native')).FlatList,
}));
vi.mock('../../../components/PressableSurface', () => ({ PressableSurface: passthrough }));
vi.mock('../../../components/ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../../components/ArtRow', () => ({ ArtRow: () => null }));
vi.mock('react-native-reanimated', () => ({
  default: { View: passthrough },
  FadeIn: { duration: () => ({}) },
  useReducedMotion: () => false,
  makeMutable: (initial: unknown) => ({ value: initial }),
  useSharedValue: (initial: unknown) => ({ value: initial }),
  withTiming: (target: unknown) => target,
  withRepeat: (animation: unknown) => animation,
  Easing: { linear: () => 0, ease: () => 0, inOut: () => () => 0, bezier: () => () => 0 },
  cancelAnimation: () => {},
  useAnimatedStyle: () => ({}),
}));

// Only the sections use these. The stories draw their views.
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({}) }));
vi.mock('../../../components/task-progress/HomeRunningNow', () => ({ HomeRunningNow: () => null }));
vi.mock('../../../components/gym-wifi/HomeWifiRow', () => ({ HomeWifiRow: () => null }));
vi.mock('../../../components/climb-videos/HostedVideoCard', () => ({ HostedVideoCard: () => null }));
vi.mock('../../../components/attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../../components/feed/HomeNativeBarView', () => ({ HomeNativeBarView: () => null }));
vi.mock('../../../components/feed/HomeTopChromeView', () => ({ HomeTopChromeView: () => null }));
// Board art and the scenes of other screens, with their gestures and GPU.
vi.mock('../StoryClimbRow', () => ({ StoryClimbArtObserverProvider: passthrough, StoryClimbThumbnail: () => null }));
vi.mock('../../../components/climbs/Climbs.stories', () => ({
  ClimbsStory: ({ listHeader }: { listHeader?: ReactElement }) => createElement('div', null, listHeader),
}));
vi.mock('../../../components/UndoSnackbar', () => ({
  UndoSnackbar: ({ message }: { message: string }) => createElement('div', null, message),
}));
vi.mock('../VideoPageScene', () => ({ useAllThere: () => () => {} }));
vi.mock('../../../components/boards/BoardThumbnail', () => ({ BoardThumbnail: () => null }));
vi.mock('../use-story-photos', () => ({ useStoryPhotos: () => [] }));

import { StoryBottomChromeMetricsProvider } from '../StoryBottomChromeMetrics';

const componentsDir = join(__dirname, '../../../components');
const storyPaths = globSync(['{home,gym-arrival}/**/*.stories.tsx', 'gym-wifi/GymWifiRow.stories.tsx'], {
  cwd: componentsDir,
}).sort();
const registry = buildStoryRegistry(
  await Promise.all(
    storyPaths.map(async (path) => {
      const loaded = (await import(join(componentsDir, path))) as { default: StoryModule };
      return { path, module: loaded.default };
    }),
  ),
);

afterEach(cleanup);

it('finds the Home stories', () => {
  expect(storyPaths).toEqual(expect.arrayContaining(['gym-arrival/GymArrival.stories.tsx', 'home/Home.stories.tsx']));
});

it.each(registry.map((entry) => [entry.id, entry] as const))('%s renders', (_id, entry) => {
  const onError = vi.fn();
  render(
    <StoryBottomChromeMetricsProvider>
      {entry.story.render({ onReady: () => {}, onError })}
    </StoryBottomChromeMetricsProvider>,
  );
  expect(onError).not.toHaveBeenCalled();
});
