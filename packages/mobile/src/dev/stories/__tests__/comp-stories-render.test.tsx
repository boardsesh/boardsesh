// @vitest-environment jsdom
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, Fragment, type ReactElement, type ReactNode } from 'react';
import { buildStoryRegistry } from '../registry-core';
import type { StoryModule } from '../types';

// Every comp story renders under the providers the story root mounts, without
// throwing. The bottom-chrome hook and its dev-build throw are real here: a comp
// view that reads `useBottomChromeMetrics()` passes only because
// `StoryBottomChromeMetricsProvider` supplies it, as it does in `StoryRoot`.
// Story files named `Comp*.stories.tsx` or `GymComp*.stories.tsx` are picked up
// by the glob below, so a later slice's stories join this test by being named
// that way. Native leaves (lists, menus, text, icons, board art) are stand-ins.

type Children = { children?: ReactNode };
const { passthrough, anyStyle, theme } = vi.hoisted(() => {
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
  const known: Record<string | symbol, unknown> = { variant: 'liquidGlass', isDark: true };
  return {
    passthrough: ({ children }: Children) => createElement('div', null, children),
    anyStyle: new Proxy({}, { get: () => ({}) }),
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
  AccessibilityInfo: { announceForAccessibility: () => {} },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-router', () => ({ useSegments: () => ['dev', 'stories', '[id]'] }));
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
  I18nextProvider: passthrough,
}));
// A story that draws another locale clones the app's instance (slice 7).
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
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => theme }));
vi.mock('../../../hooks/use-typography-styles', () => ({ useTypographyStyles: () => anyStyle }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
// The app's provider inputs, loaded (never called) with the bottom-chrome hook.
vi.mock('../../../providers/queue-provider', () => ({ useQueueSessionId: () => ({ sessionId: null }) }));
vi.mock('../../../hooks/use-bottom-accessory', () => ({
  useTabChrome: () => ({ nativeTabBar: false, liquidGlassTabBar: false, nativeAccessory: false }),
  useNativeTabBar: () => false,
}));
vi.mock('../../../hooks/use-device-layout', () => ({ useDeviceLayout: () => ({ widthClass: 'compact' }) }));
vi.mock('../../../hooks/use-sticky-accessory-presence', () => ({ useStickyAccessoryPresence: () => false }));
vi.mock('../../../lib/workout-run-store', () => ({ useWorkoutRunPendingStart: () => false }));
vi.mock('../../../components/Text', () => ({ Text: passthrough }));
vi.mock('../../../components/Icon', () => ({ Icon: () => null }));
// The claim code sheet's QR (react-native-svg underneath).
vi.mock('react-native-qrcode-svg', () => ({ default: () => null }));
vi.mock('../../../components/ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../components/PressableSurface', () => ({ PressableSurface: passthrough }));
vi.mock('../../../components/AccessibleTextInput', () => ({ AccessibleTextInput: () => null }));
vi.mock('../../../components/AppMenu', () => ({ AppMenu: passthrough }));
vi.mock('../../../components/ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../../components/StatusPill', () => ({ StatusPill: () => null }));
vi.mock('../../../components/EmptyState', () => ({ EmptyState: () => null }));
vi.mock('../../../components/TextAction', () => ({ TextAction: () => null }));
vi.mock('../../../components/ShelfHeader', () => ({ SHELF_SECTION_GAP: 28, ShelfSection: passthrough }));
// The console's rows and the lighting card's switch (slice 6).
vi.mock('../../../components/ArtRow', () => ({ ArtRow: () => null }));
vi.mock('../../../components/InsetGroupedActionRow', () => ({ InsetGroupedActionRow: () => null }));
vi.mock('../../../components/SwitchRow', () => ({ SwitchRow: () => null }));
// The climber's sheets and the Climbs capsule's swipe (slice 7).
vi.mock('../../../components/ModalSheet', () => ({
  ModalSheet: ({ header, children }: Children & { header?: ReactNode }) => createElement('div', null, header, children),
}));
vi.mock('../../../components/AccessibleBottomSheetTextInput', () => ({
  AccessibleBottomSheetTextInput: () => null,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: passthrough },
  FadeIn: { duration: () => ({}) },
  useReducedMotion: () => false,
}));
// The capsule's native glass shell; its width rule is the real one.
vi.mock('../../../components/queue-control/HeaderStatusCapsule', async () => {
  const { useContext } = await vi.importActual<typeof import('react')>('react');
  const { NativeTitleMaxWidthContext } = await vi.importActual<
    typeof import('../../../components/chrome/native-header-action-context')
  >('../../../components/chrome/native-header-action-context');
  const headerCapsuleCompact = (width: number | undefined) => width != null && width < 100;
  return {
    HeaderStatusCapsule: passthrough,
    headerCapsuleCompact,
    useHeaderCapsuleCompact: () => headerCapsuleCompact(useContext(NativeTitleMaxWidthContext)),
  };
});
vi.mock('../../../components/queue-control/WallCapsuleSwipe', () => ({ WallCapsuleSwipe: passthrough }));
vi.mock('../../../components/queue-control/use-wall-capsule-dismiss', () => ({
  useWallCapsuleDismiss: () => ({ consumePanned: () => false, dismiss: () => {}, gesture: null, animatedStyle: null }),
}));
// The wall button draws its glow on the GPU: a stand-in, so the comp wall
// button stories test their own models (slice 7).
vi.mock('../../../components/play-drawer/WallControlButton', () => ({ WallControlButton: () => null }));
// The notice card's Dismiss (the console's conflict story).
vi.mock('../../../components/Button', () => ({ Button: () => null }));
vi.mock('../../../components/InsetGroupedList', () => ({
  InsetGroupedList: passthrough,
  insetGroupedRowStyles: anyStyle,
}));

import { StoryBottomChromeMetricsProvider } from '../StoryBottomChromeMetrics';

const componentsDir = join(__dirname, '../../../components');
const storyPaths = globSync(['**/Comp*.stories.tsx', '**/GymComp*.stories.tsx'], { cwd: componentsDir }).sort();
const registry = buildStoryRegistry(
  await Promise.all(
    storyPaths.map(async (path) => {
      const loaded = (await import(join(componentsDir, path))) as { default: StoryModule };
      return { path, module: loaded.default };
    }),
  ),
);

afterEach(cleanup);

describe('comp stories', () => {
  it('finds the setup stories', () => {
    expect(registry.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        'comp-ladder-view--ready',
        'comp-roster-view--host',
        'comp-claim-code-sheet--ready',
        'comp-claim-code-sheet--expired',
        'comp-claim-code-sheet--linked',
        'gym-comps-section-view--staff',
        'comp-console-view--live',
        'comp-console-view--conflict',
        'comp-follower-card--board-taken',
      ]),
    );
  });

  it("finds the climber's stories (slice 7), the Comp screen's among them", () => {
    expect(registry.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        'comp-watch-view--live',
        'comp-watch-view--upcoming',
        'comp-watch-view--finished',
        'comp-watch-view--last-life',
        'comp-lead-up-capsule--week',
        'comp-lead-up-capsule--longest',
        'comp-sheet--live',
        'comp-join-sheet--consent',
        'comp-wall-button--comp-state',
      ]),
    );
  });

  it('draws the Comp screen only because the story root supplies bottom-chrome metrics', () => {
    const watch = registry.find((entry) => entry.id === 'comp-watch-view--live');
    // Without the provider the hook's dev-build throw fires, as it did before the fix.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<>{watch?.story.render({ onReady: () => {}, onError: () => {} })}</>)).toThrow(
      /BottomChromeMetricsProvider/,
    );
    vi.mocked(console.error).mockRestore();
  });

  it.each(registry.map((entry) => [entry.id, entry] as const))('%s renders under the story root', (_id, entry) => {
    const onError = vi.fn();
    expect(() =>
      render(
        <StoryBottomChromeMetricsProvider>
          {entry.story.render({ onReady: () => {}, onError })}
        </StoryBottomChromeMetricsProvider>,
      ),
    ).not.toThrow();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('bottom-chrome provider placement', () => {
  const tagOrder = (source: string, tags: readonly string[]) => tags.map((tag) => source.indexOf(tag));

  it('wraps every story route in the story root', () => {
    const root = readFileSync(join(__dirname, '../StoryRoot.tsx'), 'utf8');
    const [open, stack, close] = tagOrder(root, [
      '<StoryBottomChromeMetricsProvider>',
      '<Stack screenOptions',
      '</StoryBottomChromeMetricsProvider>',
    ]);
    expect(open).toBeGreaterThan(-1);
    expect(open).toBeLessThan(stack);
    expect(stack).toBeLessThan(close);
  });

  it('wraps the app root stack, so every route under app/ (comp routes included) has it', () => {
    const root = readFileSync(join(__dirname, '../../../application-root.tsx'), 'utf8');
    const [open, stack, stackEnd, close] = tagOrder(root, [
      '<BottomChromeMetricsProvider>',
      '<RootNavigationStack',
      '</RootNavigationStack>',
      '</BottomChromeMetricsProvider>',
    ]);
    expect(open).toBeGreaterThan(-1);
    expect(open).toBeLessThan(stack);
    expect(stackEnd).toBeLessThan(close);
  });
});
