// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { Children, createElement, isValidElement, useEffect, type ReactNode } from 'react';

type MaterialScreenOptions = {
  lazy?: boolean;
  href?: string | null;
  tabBarIcon?: (props: { focused: boolean; color: string; size: number }) => ReactNode;
};

const accessoryMounts = vi.hoisted(() => ({ count: 0 }));

const cfg = vi.hoisted(() => ({
  fontsLoaded: true,
  bottomChromeAvailable: true,
  jsQueueReserve: 0,
  bluetoothConnected: false,
  sessionId: null as string | null,
  // Whether this build/OS has the native BottomAccessory export (iOS 26). The layout
  // mounts the accessory only when the real resolver also sees the Liquid Glass bar.
  nativeAccessoryActive: true,
  hasCurrentClimb: false,
  variant: 'liquidGlass' as 'liquidGlass' | 'material',
  // Whether the device can render real iOS 26 glass chrome. The native tab bar
  // mounts for the Liquid Glass variant on every iPhone; glass capability only adds
  // the iOS 26 extras (accessory, search role, minimize). false models iOS 18.
  glassCapable: true,
  platformOS: 'ios' as 'ios' | 'android' | 'web',
  // iOS reports a dotted string. `prominent` (Climbs kept on screen when the bar
  // collapses) is iOS 27+.
  platformVersion: '27.0',
  deviceModelId: null as string | null,
  // 'regular' takes the tablet sidebar shell; 'compact' keeps the phone tab bars.
  widthClass: 'compact' as 'compact' | 'regular',
  // Tablet in a narrow split: compact width but still a tablet, which the shell keeps on
  // JS Tabs (never NativeTabs). Independent of widthClass; 'regular' always implies tablet.
  isTablet: false,
  // Window width drives the wall surface in the regular shell: a dedicated column
  // (landscape) vs a strip atop the pane (portrait) — see resolveWallSurface.
  windowWidth: 1024,
  // Board presence gates the wall column: no bound board → no column (the wall
  // stays the sidebar cell instead).
  boardPresenceEnabled: false,
  boardPresenceBoardId: null as number | null,
  // The column also needs a resolved active board (the panel renders its config);
  // boardId can be set from BLE without one, so the layout gates on this too.
  activeBoard: null as { uuid: string } | null,
  // Launch-fixed device-size class: 'panel-capable' (11" Pro / 13") keeps the wall
  // panel; 'sheet-only' (mini / base 11" / Air) collapses it to the sheet + tab.
  // Default panel-capable so the width-driven wall-surface tests still hold.
  wallDeviceClass: 'panel-capable' as 'panel-capable' | 'sheet-only',
  // Focused route segments — drives the wall redundancy rule (the ambient column
  // and the pane stand down while the full-screen Wall display covers the shell).
  segments: ['(tabs)', 'home'] as readonly string[],
  // The window height, and the root (window) side insets the real
  // `useVerticalTabBar` reads. The in-tab side inset comes from the real
  // native-tab-content-inset-store, which the vertical-rail tests publish to.
  windowHeight: 1366,
  windowInsets: { left: 0, right: 0 },
  materialScreens: [] as Array<{ name: string; options?: MaterialScreenOptions }>,
}));

vi.mock('expo-device', () => ({
  get modelId() {
    return cfg.deviceModelId;
  },
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return cfg.platformOS;
    },
    get Version() {
      return cfg.platformVersion;
    },
  },
  // _layout.tsx wraps the iPad shell in Views + calls StyleSheet.create at module
  // eval, so the strict RN mock must supply both.
  View: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) =>
    createElement('div', { 'data-testid': testID, 'data-style': style == null ? '' : JSON.stringify(style) }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  // The regular-width shell sizes the play pane + decides the wall surface off the window width.
  useWindowDimensions: () => ({ width: cfg.windowWidth, height: cfg.windowHeight }),
}));

vi.mock('../../../src/hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => {
    if (!cfg.bottomChromeAvailable) {
      throw new Error('No application bottom-chrome provider in isolated stories');
    }
    return { jsQueueReserve: cfg.jsQueueReserve };
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../../src/lib/integrations/use-pending-board-sync-poll', () => ({ usePendingBoardSyncPoll: vi.fn() }));
vi.mock('../../../src/components/link-reports/LinkReportHost', () => ({ LinkReportHost: 'link-host' }));
vi.mock('../../../src/components/video-compare/CompareReelHost', () => ({ CompareReelHost: 'reel-host' }));

vi.mock('../../../src/lib/ble/bluetooth-status-store', () => ({
  useBluetoothConnectedStatus: () => cfg.bluetoothConnected,
}));

vi.mock('../../../src/providers/queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: cfg.sessionId }),
}));

// Wall-aware, snapshot-stable presence gate: true for a local OR a live wall
// (board-presence) climb, held briefly across a presence blip. The layout only
// sees the combined boolean — the local-vs-wall split is unit-tested in
// use-has-accessory-climb, and the hold logic in use-sticky-accessory-presence.
vi.mock('../../../src/hooks/use-sticky-accessory-presence', () => ({
  useStickyAccessoryPresence: () => cfg.hasCurrentClimb,
}));

vi.mock('../../../src/hooks/use-device-layout', () => ({
  // `regular` is only ever reached on a tablet (a phone is always compact), so it
  // always implies isTablet; cfg.isTablet additionally models a tablet in a narrow split.
  useDeviceLayout: () => ({
    widthClass: cfg.widthClass,
    isPad: cfg.platformOS === 'ios' && (cfg.widthClass === 'regular' || cfg.isTablet),
    expanded: false,
    isTablet: cfg.widthClass === 'regular' || cfg.isTablet,
    wallDeviceClass: cfg.wallDeviceClass,
  }),
}));

// The shell renders TabletSidebar (the variant router → IpadSidebar glass rail or
// MaterialNavigationRail); mock it so the layout tests don't reach into either rail's
// native surface. The per-variant routing is covered by the variant-component tests.
vi.mock('../../../src/components/navigation/TabletSidebar', () => ({
  TabletSidebar: ({ showWallCell = true }: { showWallCell?: boolean }) =>
    createElement('aside', { 'data-tablet-sidebar': 'true', 'data-show-wall-cell': String(showWallCell) }),
}));

vi.mock('../../../src/components/play-drawer/IpadPlayPane', () => ({
  IpadPlayPane: () => createElement('aside', { 'data-ipad-play-pane': 'true' }),
}));

vi.mock('../../../src/components/board-presence/IpadWallColumn', () => ({
  IpadWallColumn: () => createElement('aside', { 'data-ipad-wall-column': 'true' }),
}));

vi.mock('../../../src/providers/board-presence-provider', () => ({
  useBoardPresenceControls: () => ({ enabled: cfg.boardPresenceEnabled, boardId: cfg.boardPresenceBoardId }),
}));

vi.mock('../../../src/lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: cfg.activeBoard }),
}));

// Counts mounts, not renders: the #5055 regression test needs to see a host that was
// unmounted and remounted, which a presence assertion alone would sail straight past.
vi.mock('../../../src/components/queue-control/QueueBottomAccessory', () => ({
  QueueBottomAccessory: () => {
    useEffect(() => {
      accessoryMounts.count += 1;
    }, []);
    return createElement('div', { 'data-accessory': 'true' });
  },
}));

vi.mock('../../../src/providers/theme-provider', () => ({
  useTheme: () => ({
    variant: cfg.variant,
    systemColors: {
      label: '#EDEDED',
      secondaryLabel: '#B0B0B0',
      separator: 'rgba(255, 255, 255, 0.12)',
    },
    m3: { outlineVariant: '#49454F' },
    // Record badge color: green for board-connected-only, amber 'live' for a
    // live session — read from the theme now (not a static import) so it
    // resolves per scheme.
    brandColors: { success: '#047857', live: '#FBBF24' },
  }),
}));

// The real pure resolver, fed from cfg, so these tests pin the layout against the
// same arbitration the bottom-chrome metrics and toasts read.
vi.mock('../../../src/hooks/use-bottom-accessory', async () => {
  const { resolveTabChrome } = await vi.importActual<typeof import('../../../src/hooks/tab-chrome')>(
    '../../../src/hooks/tab-chrome',
  );
  return {
    useTabChrome: () =>
      resolveTabChrome({
        platformOS: cfg.platformOS,
        variant: cfg.variant,
        glassCapable: cfg.glassCapable,
        accessoryAvailable: cfg.nativeAccessoryActive,
      }),
  };
});

// The real `useVerticalTabBar` runs; only the root safe-area read is stubbed.
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, ...cfg.windowInsets }),
}));

// Stub the Material-variant path so it doesn't pull in native modules.
vi.mock('expo-router', () => {
  const Tabs = Object.assign(
    ({
      children,
      detachInactiveScreens,
      screenOptions,
    }: {
      children?: ReactNode;
      detachInactiveScreens?: boolean;
      screenOptions?: { freezeOnBlur?: boolean };
    }) =>
      createElement(
        'nav',
        {
          'data-tabs-material': 'true',
          // Surface the #3153 residency props so tests can pin the platform matrix.
          'data-detach-inactive-screens': detachInactiveScreens === undefined ? 'unset' : String(detachInactiveScreens),
          'data-freeze-on-blur':
            screenOptions?.freezeOnBlur === undefined ? 'unset' : String(screenOptions.freezeOnBlur),
        },
        children,
      ),
    {
      Screen: ({ name, options }: { name: string; options?: MaterialScreenOptions }) => {
        const screen = { name, options };
        const existingIndex = cfg.materialScreens.findIndex((entry) => entry.name === name);
        if (existingIndex === -1) {
          cfg.materialScreens.push(screen);
        } else {
          cfg.materialScreens[existingIndex] = screen;
        }
        return null;
      },
    },
  );

  return { Tabs, useSegments: () => cfg.segments };
});

vi.mock('../../../src/components/navigation/MaterialTabBar', () => ({
  MaterialTabBar: () => createElement('nav', { 'data-material-tab-bar': 'true' }),
}));

vi.mock('../../../src/lib/material-design-icon-font', () => ({
  isMaterialDesignIconFontReady: () => cfg.fontsLoaded,
  subscribeToMaterialDesignIconFont: () => () => {},
  loadMaterialDesignIconFont: () => Promise.resolve(),
}));
vi.mock('@react-native-vector-icons/material-design-icons', () => ({
  MaterialDesignIcons: ({ name, color, size }: { name: string; color: string; size: number }) => {
    if (!cfg.fontsLoaded) {
      throw new Error('The icon font is not registered yet');
    }
    return createElement('span', { 'data-glyph': name, 'data-color': color, 'data-size': size });
  },
}));

vi.mock('expo-router/native-tabs', () => {
  const Trigger = Object.assign(
    ({
      name,
      hidden,
      role,
      prominent,
      disableAutomaticSearchActivation,
      children,
    }: {
      name: string;
      hidden?: boolean;
      role?: string;
      prominent?: boolean;
      disableAutomaticSearchActivation?: boolean;
      children?: ReactNode;
    }) =>
      // Model NativeTabs: a `hidden` trigger declares the route but is not a tab.
      hidden
        ? null
        : createElement(
            'section',
            {
              'data-trigger': name,
              'data-tab-role': role,
              'data-prominent': String(prominent ?? false),
              'data-search-activation-disabled': disableAutomaticSearchActivation,
            },
            children,
          ),
    {
      Icon: ({ sf }: { sf?: unknown }) => createElement('span', { 'data-icon': 'true', 'data-sf': JSON.stringify(sf) }),
      Label: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
      Badge: ({ children, selectedBackgroundColor }: { children?: ReactNode; selectedBackgroundColor?: string }) =>
        createElement(
          'span',
          { 'data-badge': 'true', 'data-selected-background-color': selectedBackgroundColor ?? '' },
          children,
        ),
    },
  );

  const NativeTabs = Object.assign(
    ({
      children,
      disableTransparentOnScrollEdge,
      minimizeBehavior,
      iconColor,
      labelStyle,
      tintColor,
      badgeBackgroundColor,
      unstable_nativeProps,
      sidebarAdaptable,
    }: {
      children?: ReactNode;
      sidebarAdaptable?: boolean;
      disableTransparentOnScrollEdge?: boolean;
      minimizeBehavior?: string;
      iconColor?: unknown;
      labelStyle?: unknown;
      tintColor?: unknown;
      badgeBackgroundColor?: string;
      unstable_nativeProps?: { ios?: { bottomAccessoryHidden?: boolean } };
    }) => {
      // Expo validates every declared screen before hiding any tab items. A
      // hidden trigger still registers a route and must not duplicate its name.
      const triggers = Children.toArray(children).filter(
        (child) => isValidElement<{ name: string; hidden?: boolean }>(child) && child.type === Trigger,
      );
      const names = triggers.map((child) => (isValidElement<{ name: string }>(child) ? child.props.name : ''));
      if (new Set(names).size !== names.length) {
        throw new Error(`Screen names must be unique: ${names.join(',')}`);
      }
      return createElement(
        'nav',
        {
          'data-tabs': 'true',
          'data-disable-transparent-on-scroll-edge': String(disableTransparentOnScrollEdge),
          'data-registered-trigger-names': JSON.stringify(names),
          'data-sidebar-adaptable': String(sidebarAdaptable ?? false),
          'data-minimize-behavior': minimizeBehavior ?? '',
          'data-icon-color': JSON.stringify(iconColor),
          'data-label-style': JSON.stringify(labelStyle),
          'data-tint-color': typeof tintColor === 'string' ? tintColor : '',
          'data-badge-background-color': badgeBackgroundColor ?? '',
          'data-bottom-accessory-hidden': String(unstable_nativeProps?.ios?.bottomAccessoryHidden ?? false),
        },
        children,
      );
    },
    {
      BottomAccessory: ({ children }: { children?: ReactNode }) =>
        createElement('div', { 'data-bottom-accessory': 'true' }, children),
      Trigger,
    },
  );

  return { NativeTabs };
});

import TabLayout, { unstable_settings } from '../_layout';
import { TabLayoutView } from '../../../src/components/navigation/TabLayoutView';
import {
  publishNativeTabContentInsetSides,
  resetNativeTabContentInsetForTests,
} from '../../../src/lib/native-tab-content-inset-store';
import { TAB_BADGE_CONNECTED, TAB_BADGE_LIVE } from '../../../src/components/navigation/tab-badge';
import { markWallDisplayMounted } from '../../../src/lib/wall-display-presence';
import { resetClimbsTabBarSearchLaunchChoiceForTests } from '../../../src/hooks/use-climbs-tab-bar-search';
// Static, unlike the start-up test's dynamic import: that test resets the module
// graph, and the layout imported above reads this instance of the store.
import { setSetting as setLoadedSetting } from '../../../src/settings/hooks';

describe('TabLayout', () => {
  const expectedTabOrder = ['home', 'record', 'discover', 'profile', 'climbs'];

  beforeEach(() => {
    cfg.bottomChromeAvailable = true;
    cfg.jsQueueReserve = 0;
    cfg.fontsLoaded = true;
    cfg.bluetoothConnected = false;
    cfg.sessionId = null;
    cfg.nativeAccessoryActive = true;
    cfg.hasCurrentClimb = false;
    accessoryMounts.count = 0;
    cfg.variant = 'liquidGlass';
    cfg.glassCapable = true;
    cfg.platformOS = 'ios';
    cfg.platformVersion = '27.0';
    cfg.deviceModelId = null;
    cfg.widthClass = 'compact';
    cfg.isTablet = false;
    cfg.windowWidth = 1024;
    cfg.boardPresenceEnabled = false;
    cfg.boardPresenceBoardId = null;
    cfg.activeBoard = null;
    cfg.wallDeviceClass = 'panel-capable';
    cfg.segments = ['(tabs)', 'home'];
    cfg.windowHeight = 1366;
    cfg.windowInsets = { left: 0, right: 0 };
    resetNativeTabContentInsetForTests();
    cfg.materialScreens = [];
  });

  it.each([
    { platform: 'ios' as const, nativeTabBar: true, isTablet: false },
    { platform: 'ios' as const, nativeTabBar: true, isTablet: true },
    { platform: 'web' as const, nativeTabBar: false, isTablet: true },
  ])('renders isolated tab stories without application chrome providers: %j', (layout) => {
    cfg.bottomChromeAvailable = false;
    cfg.platformOS = layout.platform;
    cfg.variant = layout.nativeTabBar ? 'liquidGlass' : 'material';
    const { container } = render(
      <TabLayoutView
        nativeTabBar={layout.nativeTabBar}
        deviceLayout={{
          isTablet: layout.isTablet,
          isPad: layout.platform === 'ios' && layout.isTablet,
          widthClass: layout.isTablet ? 'regular' : 'compact',
        }}
        showRecordBadge={false}
        hasLiveSession={false}
        tabBarMinimizeBehavior={undefined}
        accessoryNativeProps={undefined}
        prominentClimbsTab={false}
        climbsSearchTab={false}
        showDetailPane={layout.isTablet}
        showWallColumn={false}
        wallDisplayOpen={false}
        playPaneWidth={320}
        paneBottomClearance={0}
        renderTabBar={() => null}
      />,
    );
    expect(container.querySelector('nav')).not.toBeNull();
    if (layout.platform === 'web') {
      expect(container.querySelector('[data-testid="desktop-play-pane"]')?.getAttribute('data-style')).toContain(
        '"paddingBottom":0',
      );
    }
  });

  it('keeps every Material tab glyph unmounted until its font is ready, then restores both states', () => {
    cfg.platformOS = 'android';
    cfg.variant = 'material';
    cfg.fontsLoaded = false;
    render(<TabLayout />);
    const expectedGlyphs = [
      ['home', 'home-outline'],
      ['record-circle', 'record-circle-outline'],
      ['bookmark-multiple', 'bookmark-multiple-outline'],
      ['account-circle', 'account-circle-outline'],
      ['magnify', 'magnify'],
    ];
    expect(cfg.materialScreens).toHaveLength(5);
    const tabIcons = cfg.materialScreens.flatMap((screen) => {
      const icon = screen.options?.tabBarIcon;
      expect(icon).toBeTypeOf('function');
      return [
        icon!({ focused: true, color: '#A78BFA', size: 28 }),
        icon!({ focused: false, color: '#C9C2D4', size: 24 }),
      ];
    });
    const icons = render(<>{tabIcons}</>);
    expect(icons.container.querySelector('[data-glyph]')).toBeNull();

    cfg.fontsLoaded = true;
    icons.rerender(
      <>
        {cfg.materialScreens.flatMap((screen) => [
          screen.options!.tabBarIcon!({ focused: true, color: '#A78BFA', size: 28 }),
          screen.options!.tabBarIcon!({ focused: false, color: '#C9C2D4', size: 24 }),
        ])}
      </>,
    );
    const glyphs = Array.from(icons.container.querySelectorAll('[data-glyph]'));
    expect(glyphs.map((glyph) => glyph.getAttribute('data-glyph'))).toEqual(expectedGlyphs.flat());
    for (const [index, glyph] of glyphs.entries()) {
      expect(glyph.getAttribute('data-color')).toBe(index % 2 === 0 ? '#A78BFA' : '#C9C2D4');
      expect(glyph.getAttribute('data-size')).toBe(index % 2 === 0 ? '28' : '24');
    }
  });

  it('selects Climbs by default without changing the tab order', () => {
    expect(unstable_settings.initialRouteName).toBe('climbs');
  });

  // The navigator reads the start-up choice once, when this module loads, so
  // the next launch is a fresh module graph that finds the stored value there.
  // The bar's order is the test below; only the selected tab moves.
  it('selects Home on the next launch once the climber chose Home', async () => {
    vi.resetModules();
    const { setSetting } = await import('../../../src/settings/hooks');
    setSetting('startupScreen', 'home');
    try {
      const nextLaunch = await import('../_layout');

      expect(nextLaunch.unstable_settings.initialRouteName).toBe('home');
      // The module already loaded keeps what it read at its own launch.
      expect(unstable_settings.initialRouteName).toBe('climbs');
    } finally {
      setSetting('startupScreen', 'climbs');
    }
  });

  // Home leads; Climbs is the rightmost tab, like Apple Music's Search tab.
  it('renders Home as the leftmost native tab and Climbs as the rightmost', () => {
    const { container } = render(<TabLayout />);
    const triggerNames = Array.from(container.querySelectorAll('[data-trigger]')).map((trigger) =>
      trigger.getAttribute('data-trigger'),
    );

    expect(triggerNames).toEqual(expectedTabOrder);
  });

  it.each([
    ['phone', 'compact', false, true],
    ['phone', 'compact', false, false],
    ['split iPad', 'compact', true, true],
    ['split iPad', 'compact', true, false],
    ['regular iPad', 'regular', true, true],
    ['regular iPad', 'regular', true, false],
  ] as const)(
    'registers five unique native tabs on %s/%s (tablet=%s, glass=%s)',
    (_device, widthClass, isTablet, glassCapable) => {
      cfg.widthClass = widthClass;
      cfg.isTablet = isTablet;
      cfg.glassCapable = glassCapable;
      const { container } = render(<TabLayout />);
      const registered = JSON.parse(
        container.querySelector('[data-tabs]')!.getAttribute('data-registered-trigger-names')!,
      ) as string[];
      // Five tabs (HIG Tab bars: "aim for a default list of five or fewer"). The
      // iPad "On the Wall" tab became the full-screen Wall display route.
      expect(registered).toHaveLength(5);
      expect(new Set(registered).size).toBe(5);
      expect(registered).not.toContain('wall');
      expect(container.querySelector('[data-trigger="wall"]')).toBeNull();
    },
  );

  it('makes Climbs the search tab on the iOS 26 iPhone bar by default, like Apple Music', () => {
    // role="search" is a UISearchTab: iOS brings the Climbs screen's name search
    // field into the bar. Selecting the tab must not focus it, or the list can
    // never be reached without the keyboard.
    const { container } = render(<TabLayout />);
    const climbs = container.querySelector('[data-trigger="climbs"]');

    expect(climbs?.getAttribute('data-tab-role')).toBe('search');
    expect(container.querySelectorAll('[data-tab-role]')).toHaveLength(1);
    expect(climbs?.getAttribute('data-search-activation-disabled')).toBe('true');
  });

  // iOS 27 sets a search tab apart only while it activates search on selection.
  // With activation off, `prominent` keeps it apart; iOS 26.x does it unasked.
  it.each([
    ['27.0', true],
    ['26.1', false],
  ] as const)(
    'keeps the search tab apart through prominent only where needed (iOS %s)',
    (platformVersion, prominent) => {
      cfg.platformVersion = platformVersion;
      const { container } = render(<TabLayout />);
      const climbs = container.querySelector('[data-trigger="climbs"]');

      expect(climbs?.getAttribute('data-tab-role')).toBe('search');
      expect(climbs?.getAttribute('data-prominent')).toBe(String(prominent));
    },
  );

  it('keeps Climbs an ordinary labelled tab when the climber turned the search tab off', () => {
    setLoadedSetting('climbsTabBarSearch', false);
    resetClimbsTabBarSearchLaunchChoiceForTests();
    try {
      const { container } = render(<TabLayout />);
      const climbs = container.querySelector('[data-trigger="climbs"]');

      expect(climbs?.hasAttribute('data-tab-role')).toBe(false);
      expect(climbs?.hasAttribute('data-search-activation-disabled')).toBe(false);
      expect(container.querySelector('[data-tab-role]')).toBeNull();
      expect(climbs?.textContent).toContain('mobile.nav.climbs');
    } finally {
      setLoadedSetting('climbsTabBarSearch', true);
      resetClimbsTabBarSearchLaunchChoiceForTests();
    }
  });

  it('holds the launch choice until the next start, so a flip never remounts the open tab', () => {
    render(<TabLayout />);
    setLoadedSetting('climbsTabBarSearch', false);
    try {
      const { container } = render(<TabLayout />);
      expect(container.querySelector('[data-trigger="climbs"]')?.getAttribute('data-tab-role')).toBe('search');
    } finally {
      setLoadedSetting('climbsTabBarSearch', true);
      resetClimbsTabBarSearchLaunchChoiceForTests();
    }
  });

  it.each([
    ['26.0', null],
    ['26.1', 'search'],
    ['26.4.1', 'search'],
    ['27.0', 'search'],
  ] as const)('makes Climbs the search tab only where iOS has a UISearchTab (iOS %s)', (platformVersion, role) => {
    cfg.platformVersion = platformVersion;
    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-trigger="climbs"]')?.getAttribute('data-tab-role')).toBe(role);
  });

  it('keeps Climbs an ordinary tab in the iPad sidebar bar', () => {
    cfg.isTablet = true;
    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tab-role]')).toBeNull();
  });

  it('keeps Duo on an ordinary tab before measurement and across every fold state', () => {
    cfg.deviceModelId = 'iPhone19,4';
    cfg.platformVersion = '27.2.1';
    cfg.windowWidth = 466;
    cfg.windowHeight = 678;
    setLoadedSetting('climbsTabBarSearch', true);
    resetClimbsTabBarSearchLaunchChoiceForTests();
    const { container, rerender } = render(<TabLayout />);
    const initialTrigger = container.querySelector('[data-trigger="climbs"]');
    const expectOrdinaryTab = () => {
      const climbs = container.querySelector('[data-trigger="climbs"]');
      expect(climbs).toBe(initialTrigger);
      expect(climbs?.hasAttribute('data-tab-role')).toBe(false);
      expect(climbs?.hasAttribute('data-search-activation-disabled')).toBe(false);
      expect(climbs?.getAttribute('data-prominent')).toBe('false');
      expect(container.querySelectorAll('[data-trigger]')).toHaveLength(5);
    };
    expectOrdinaryTab();
    act(() => publishNativeTabContentInsetSides(0, 84));
    expectOrdinaryTab();
    for (const [width, height, sideInset] of [
      [669, 951, 0],
      [951, 669, 84],
      [466, 678, 84],
    ]) {
      cfg.windowWidth = width;
      cfg.windowHeight = height;
      act(() => publishNativeTabContentInsetSides(0, sideInset));
      rerender(<TabLayout />);
      expectOrdinaryTab();
    }
  });

  // Apple Music keeps Search on screen at the right when the bar collapses. iOS 27
  // does that for a prominent tab; the API does not exist below 27. Only asked of
  // the ordinary Climbs tab: the search tab stays apart on its own.
  it.each([
    ['iOS 27 iPhone', '27.0', true, false, true],
    ['iOS 26 iPhone', '26.1', true, false, false],
    ['iOS 18 iPhone', '18.6', false, false, false],
    ['iOS 27 iPad', '27.0', true, true, false],
  ] as const)(
    'keeps Climbs prominent only where the bar collapses and the API exists (%s)',
    (_label, platformVersion, glassCapable, isTablet, expected) => {
      setLoadedSetting('climbsTabBarSearch', false);
      resetClimbsTabBarSearchLaunchChoiceForTests();
      cfg.platformVersion = platformVersion;
      cfg.glassCapable = glassCapable;
      cfg.isTablet = isTablet;
      try {
        const { container } = render(<TabLayout />);

        expect(container.querySelector('[data-trigger="climbs"]')?.getAttribute('data-prominent')).toBe(
          String(expected),
        );
        expect(container.querySelectorAll('[data-prominent="true"]')).toHaveLength(expected ? 1 : 0);
      } finally {
        setLoadedSetting('climbsTabBarSearch', true);
        resetClimbsTabBarSearchLaunchChoiceForTests();
      }
    },
  );

  it('registers Home as the leftmost material tab and Climbs as the rightmost', () => {
    cfg.variant = 'material';

    render(<TabLayout />);

    expect(cfg.materialScreens.map((screen) => screen.name)).toEqual(expectedTabOrder);
  });

  it('gives an iOS 18 iPhone on Liquid Glass the native tab bar, not the JS Material bar', () => {
    // HIG Tab bars: the system bar on every iPhone. iOS 18 renders no real glass,
    // but it still gets UIKit's UITabBar through NativeTabs.
    cfg.variant = 'liquidGlass';
    cfg.glassCapable = false;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tabs="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tabs-material="true"]')).toBeNull();
    expect(container.querySelector('[data-material-tab-bar="true"]')).toBeNull();
    const triggerNames = Array.from(container.querySelectorAll('[data-trigger]')).map((trigger) =>
      trigger.getAttribute('data-trigger'),
    );
    expect(triggerNames).toEqual(expectedTabOrder);
  });

  it('keeps the classic iOS tab background visible over Home at the scroll edge', () => {
    cfg.variant = 'liquidGlass';
    cfg.platformVersion = '17.5';
    cfg.glassCapable = false;

    const { container } = render(<TabLayout />);
    const tabs = container.querySelector('[data-tabs="true"]');

    expect(tabs?.getAttribute('data-disable-transparent-on-scroll-edge')).toBe('true');
  });

  it('leaves the iOS 26-only extras off the iOS 18 native bar', () => {
    // No minimize behavior (react-native-screens warns below iOS 26), no search role
    // (iOS 18 has no separated search tab), and no accessory even
    // with a climb current: the floating JS queue bar carries it instead.
    cfg.variant = 'liquidGlass';
    cfg.glassCapable = false;
    cfg.hasCurrentClimb = true;

    const { container } = render(<TabLayout />);
    const tabs = container.querySelector('[data-tabs="true"]');

    expect(tabs?.getAttribute('data-minimize-behavior')).toBe('');
    expect(container.querySelector('[data-tab-role="search"]')).toBeNull();
    expect(container.querySelector('[data-trigger="climbs"]')).not.toBeNull();
    expect(container.querySelector('[data-bottom-accessory="true"]')).toBeNull();
    expect(accessoryMounts.count).toBe(0);
  });

  it('keeps the JS Material tab bar for Liquid Glass off iOS', () => {
    // Android forced to the Liquid Glass variant has no UIKit tab bar to use.
    cfg.platformOS = 'android';
    cfg.variant = 'liquidGlass';
    cfg.glassCapable = false;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tabs-material="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tabs="true"]')).toBeNull();
    expect(cfg.materialScreens.map((screen) => screen.name)).toEqual(expectedTabOrder);
  });

  it('keeps native iPad tabs across a sidebar resize', () => {
    cfg.isTablet = true;
    cfg.widthClass = 'compact';
    const { container, rerender } = render(<TabLayout />);
    const navigator = container.querySelector('[data-tabs="true"]');
    expect(navigator?.getAttribute('data-sidebar-adaptable')).toBe('true');
    expect(container.querySelector('[data-accessory="true"]')).toBeNull();
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    rerender(<TabLayout />);
    expect(container.querySelector('[data-tabs="true"]')).toBe(navigator);
    expect(container.querySelectorAll('[data-trigger]')).toHaveLength(5);
    expect(container.querySelector('[data-tablet-sidebar="true"]')).toBeNull();
  });

  it('clears the desktop card below the selected-climb pane', () => {
    cfg.platformOS = 'web';
    cfg.variant = 'material';
    cfg.widthClass = 'regular';
    cfg.isTablet = true;
    cfg.windowWidth = 1440;
    cfg.jsQueueReserve = 48;
    const { container, rerender } = render(<TabLayout />);
    expect(container.querySelector('[data-testid="desktop-play-pane"]')?.getAttribute('data-style')).toContain(
      '"paddingBottom":48',
    );
    cfg.jsQueueReserve = 0;
    rerender(<TabLayout />);
    expect(container.querySelector('[data-testid="desktop-play-pane"]')?.getAttribute('data-style')).toContain(
      '"paddingBottom":0',
    );
  });

  it('gives native iPad the Music MiniPlayer: the accessory, and no pane or wall column', () => {
    cfg.isTablet = true;
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    cfg.hasCurrentClimb = true;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board' };

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tabs="true"]')?.getAttribute('data-sidebar-adaptable')).toBe('true');
    expect(container.querySelector('[data-bottom-accessory="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-play-pane="true"]')).toBeNull();
    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
  });

  it('renders the iPad sidebar shell at regular width and registers all five tabs', () => {
    cfg.variant = 'material';
    // Regular-width iPad takes the sidebar branch before the native/Material tab
    // bars: the glass sidebar carries navigation and the native iOS 26 tab bar is
    // gone, but the Tabs navigator still registers every tab screen.
    cfg.widthClass = 'regular';

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tablet-sidebar="true"]')).not.toBeNull();
    // The right column hosts the PlayDrawer pane (replaces the floating accessory bar).
    expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
    // At narrow-regular width (1024) the wall has no room for a column, so it stays
    // the sidebar cell — no dedicated column, rail cell shown.
    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('true');
    expect(container.querySelector('[data-tabs="true"]')).toBeNull();
    expect(cfg.materialScreens.map((screen) => screen.name)).toEqual(expectedTabOrder);
  });

  it('mounts the same shell on an Android tablet (Material variant, regular width, no NativeTabs)', () => {
    // An Android tablet resolves the Material variant and, at regular width, takes the
    // adaptive-shell branch exactly like an iPad: the rail (TabletSidebar → the M3
    // navigation rail) carries navigation over a hidden JS Tabs bar, with the detail
    // pane beside it. The native glass tab bar never exists on Android.
    cfg.platformOS = 'android';
    cfg.variant = 'material';
    cfg.glassCapable = false;
    cfg.widthClass = 'regular';

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tablet-sidebar="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tabs="true"]')).toBeNull();
    expect(cfg.materialScreens.map((screen) => screen.name)).toEqual(expectedTabOrder);
  });

  it('keeps a compact Android tablet (small multi-window split) on the Material bar, no rail', () => {
    // A tablet in a small freeform / split-screen window is still a tablet (sw600dp,
    // launch-fixed) but reads `compact` from the live width — so it stays on the single
    // JS Tabs navigator + Material bar with no rail, mirroring an iPad in a narrow split.
    cfg.platformOS = 'android';
    cfg.variant = 'material';
    cfg.glassCapable = false;
    cfg.widthClass = 'compact';
    cfg.isTablet = true;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tabs-material="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')).toBeNull();
    expect(container.querySelector('[data-tabs="true"]')).toBeNull();
  });

  it.each(['android', 'web'] as const)('preserves the %s navigator when switching to the rail', (platform) => {
    cfg.platformOS = platform;
    cfg.variant = 'material';
    cfg.glassCapable = false;
    cfg.isTablet = platform === 'web';
    cfg.widthClass = 'compact';
    cfg.windowWidth = 390;

    const { container, rerender } = render(<TabLayout />);
    const tabsNavigator = container.querySelector('[data-tabs-material="true"]');

    expect(tabsNavigator).not.toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')).toBeNull();

    cfg.widthClass = 'regular';
    cfg.windowWidth = 1440;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };
    rerender(<TabLayout />);

    expect(container.querySelector('[data-tabs-material="true"]')).toBe(tabsNavigator);
    expect(container.querySelector('[data-tablet-sidebar="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-wall-column="true"]')).not.toBeNull();
    expect(cfg.materialScreens.map((screen) => screen.name)).toEqual(expectedTabOrder);
  });

  it('suppresses the detail pane on the tightest regular portraits, keeping the list full width', () => {
    cfg.variant = 'material';
    // iPad mini portrait (744): sidebar (96) + the pane's 320pt floor would leave the
    // browse list ~328pt — below the 400pt readable floor — so resolveDetailPaneSurface
    // drops the pane and the compact bottom-sheet PlayDrawer hosts the drawer instead.
    cfg.widthClass = 'regular';
    cfg.windowWidth = 744;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('reel-host[ispane] link-host[ispane] [data-tablet-sidebar="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-play-pane="true"]')).toBeNull();
    // No room for a wall column at this width either — the wall stays the sidebar cell.
    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
  });

  it('shows the dedicated wall column in landscape with a bound board, hiding the rail cell', () => {
    cfg.variant = 'material';
    // Wide enough for sidebar + browse list + detail pane + wall column (1366), and
    // a board is bound — so the wall graduates to its own column and the ambient
    // sidebar cell steps aside (one wall surface per layout).
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-wall-column="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('false');
    // The detail pane mounts alongside the list and the dedicated wall column — the
    // pixel widths of each are covered by size-class.test.ts (resolveDetailPaneWidth,
    // WALL_COLUMN_WIDTH), so assert the surfaces are present, not their arithmetic.
    expect(container.querySelector('reel-host[ispane] link-host[ispane] [data-ipad-play-pane="true"]')).not.toBeNull();
  });

  it('shows the dedicated wall column on a landscape Android tablet with a bound board', () => {
    cfg.variant = 'material';
    // The chosen v1 scope: a wide Android tablet is panel-capable (no dp floor), so
    // the wall graduates to its own column beside the browse list + detail pane —
    // exactly the wall-mounted-gym-tablet scenario, in Material dress.
    cfg.platformOS = 'android';
    cfg.glassCapable = false;
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1280;
    cfg.wallDeviceClass = 'panel-capable';
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };

    const { container } = render(<TabLayout />);

    // `data-ipad-*` markers keep the shared components' names: IpadPlayPane /
    // IpadWallColumn are variant-agnostic and render on Android too (only the glass
    // IpadSidebar is iOS-specific, swapped for the rail via TabletSidebar).
    expect(container.querySelector('[data-ipad-wall-column="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
  });

  it('collapses the wall column to the sheet on a small (sheet-only) iPad, even in landscape', () => {
    cfg.variant = 'material';
    // iPad mini / base 11" / Air 11": physically below the 11" Pro, so the wall panel
    // is dropped even though the window is wide enough for a column — the wall reaches
    // the user via the BoardSheet and its Wall display instead.
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    cfg.wallDeviceClass = 'sheet-only';
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    // No rich wall surface on this device → the ambient sidebar cell stays the launcher.
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('true');
  });

  it('hides the wall column and the pane while the Wall display covers the shell', () => {
    cfg.variant = 'material';
    // Panel-capable landscape with a bound board would show the column, but the
    // Wall display already shows the same feed full screen — so the ambient
    // column steps aside (no two live copies of the feed behind an opaque kiosk).
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };
    // The player pushed over the kiosk is the focused route; the display is still
    // in the stack, so nothing may remount behind it.
    cfg.segments = ['play'];
    const release = markWallDisplayMounted();

    try {
      const { container, rerender } = render(<TabLayout />);

      expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
      // The pane is covered too, so it is not mounted behind the display.
      expect(container.querySelector('[data-ipad-play-pane="true"]')).toBeNull();
      // The surface still EXISTS for this layout, so the sidebar cell stays hidden — it
      // doesn't pop back in merely because the display is open.
      expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe(
        'false',
      );

      // Leaving the display brings both back.
      act(() => release());
      rerender(<TabLayout />);
      expect(container.querySelector('[data-ipad-wall-column="true"]')).not.toBeNull();
      expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
    } finally {
      release();
    }
  });

  it('hides the sidebar wall cell when the portrait play-pane strip owns the wall surface', () => {
    cfg.variant = 'material';
    // 13" portrait has room for the play pane but not the dedicated wall column.
    // The wall therefore renders as the strip inside IpadPlayPane, so the sidebar
    // cell steps aside just like it does for the landscape wall column.
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1032;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('false');
  });

  it('keeps the sidebar wall cell when tight regular width suppresses the play pane', () => {
    cfg.variant = 'material';
    // iPad mini portrait has no play pane, so there is no strip host either. The
    // sidebar cell remains the only wall affordance in that regular-width shell.
    cfg.widthClass = 'regular';
    cfg.windowWidth = 744;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = { uuid: 'board-1' };

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-play-pane="true"]')).toBeNull();
    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('true');
  });

  it('keeps the sidebar wall cell in portrait while the active board config is unresolved', () => {
    cfg.variant = 'material';
    // Presence can be bound from BLE before the active board query resolves. The
    // strip cannot render a useful wall surface yet, so the sidebar cell remains.
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1032;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = null;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-play-pane="true"]')).not.toBeNull();
    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('true');
  });

  it('keeps the wall as the sidebar cell (no column) when no board is bound', () => {
    cfg.variant = 'material';
    // Landscape width, but presence has no bound board — an empty column would be
    // dead space, so the wall stays the ambient sidebar cell.
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = null;
    cfg.activeBoard = { uuid: 'board-1' };

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('true');
  });

  it('does not reserve a wall column when a board is BLE-bound but no active board is resolved', () => {
    cfg.variant = 'material';
    // boardId can be set from the BLE serial before/without an active board; the
    // column renders its content from the active board config, so without one the
    // layout must NOT reserve the 300pt column (it would be dead space).
    cfg.widthClass = 'regular';
    cfg.windowWidth = 1366;
    cfg.boardPresenceEnabled = true;
    cfg.boardPresenceBoardId = 1;
    cfg.activeBoard = null;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-ipad-wall-column="true"]')).toBeNull();
    expect(container.querySelector('[data-tablet-sidebar="true"]')?.getAttribute('data-show-wall-cell')).toBe('true');
  });

  it('does not render the Record badge when no status is active', () => {
    const { container } = render(<TabLayout />);
    const recordTrigger = container.querySelector('[data-trigger="record"]') as HTMLElement;

    expect(recordTrigger.querySelector('[data-badge="true"]')).toBeNull();
  });

  it('fills the selected native tab icon and keeps the outline when unselected (HIG Tab bars)', () => {
    const { container } = render(<TabLayout />);
    const symbols = Object.fromEntries(
      Array.from(container.querySelectorAll('[data-trigger]')).map((trigger) => [
        trigger.getAttribute('data-trigger'),
        JSON.parse(trigger.querySelector('[data-icon]')?.getAttribute('data-sf') ?? 'null') as unknown,
      ]),
    );

    expect(symbols).toEqual({
      home: { default: 'house', selected: 'house.fill' },
      climbs: 'magnifyingglass',
      record: { default: 'record.circle', selected: 'record.circle.fill' },
      discover: { default: 'bookmark', selected: 'bookmark.fill' },
      profile: { default: 'person.crop.circle', selected: 'person.crop.circle.fill' },
    });
  });

  it('keeps native tab minimization enabled globally', () => {
    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tabs="true"]')?.getAttribute('data-minimize-behavior')).toBe('onScrollDown');
  });

  describe('a vertical tab rail (iPhone Duo)', () => {
    const minimizeBehavior = (container: HTMLElement) =>
      container.querySelector('[data-tabs="true"]')?.getAttribute('data-minimize-behavior');

    it('keeps minimizing on a portrait iPhone once a tab reports no side inset', () => {
      // An iPhone 17 Pro: the probe's first publish is a 0 side inset.
      cfg.windowWidth = 402;
      cfg.windowHeight = 874;
      act(() => publishNativeTabContentInsetSides(0, 0));
      const { container } = render(<TabLayout />);

      expect(minimizeBehavior(container)).toBe('onScrollDown');
    });

    it('stops minimizing when a tab measures the rail, and resumes when it goes', () => {
      // The Duo's outer display, 466 x 678pt. Minimized, its rail kept only Climbs
      // and hid the other four tabs.
      cfg.windowWidth = 466;
      cfg.windowHeight = 678;
      const { container } = render(<TabLayout />);
      expect(minimizeBehavior(container)).toBe('onScrollDown');

      // INFERRED: the rail plus the side status bar, 84pt as on the inner display.
      act(() => publishNativeTabContentInsetSides(0, 84));
      expect(minimizeBehavior(container)).toBe('never');

      act(() => publishNativeTabContentInsetSides(0, 0));
      expect(minimizeBehavior(container)).toBe('onScrollDown');
    });

    it('reads the rail from the window inset before any tab measures', () => {
      cfg.windowWidth = 466;
      cfg.windowHeight = 678;
      cfg.windowInsets = { left: 0, right: 62 };
      const { container } = render(<TabLayout />);

      expect(minimizeBehavior(container)).toBe('never');
    });

    it("never minimizes on the Duo's inner display in landscape", () => {
      cfg.windowWidth = 951;
      cfg.windowHeight = 669;
      const { container } = render(<TabLayout />);

      expect(minimizeBehavior(container)).toBe('never');
    });

    // Hiding the accessory beside a vertical rail collapses the rail to Climbs, so
    // the filter boards keep it there and clear it through the tab's inset.
    it.each([
      ['closed', 466, 678, 84],
      ['open in landscape', 951, 669, 84],
    ])('keeps the accessory on the hold and zone filter boards on the %s Duo', (_pose, width, height, sideInset) => {
      cfg.windowWidth = width;
      cfg.windowHeight = height;
      cfg.nativeAccessoryActive = true;
      cfg.hasCurrentClimb = true;
      act(() => publishNativeTabContentInsetSides(0, sideInset));

      for (const route of ['holds', 'zone']) {
        cfg.segments = ['(tabs)', 'climbs', route];
        const { container, unmount } = render(<TabLayout />);
        expect(container.querySelector('[data-tabs="true"]')?.getAttribute('data-bottom-accessory-hidden')).toBe(
          'false',
        );
        unmount();
      }
    });
  });

  it.each(['regular', 'compact'] as const)('lets UIKit resolve iPad selection contrast at %s width', (widthClass) => {
    cfg.isTablet = true;
    cfg.widthClass = widthClass;
    const { container } = render(<TabLayout />);
    const tabs = container.querySelector('[data-tabs="true"]');
    expect(tabs).not.toBeNull();
    expect(tabs?.hasAttribute('data-icon-color')).toBe(false);
    expect(tabs?.hasAttribute('data-label-style')).toBe(false);
    expect(tabs?.getAttribute('data-tint-color')).toBe('');
  });

  it('uses adaptive neutral colors for native Liquid Glass tab icons and labels', () => {
    const { container } = render(<TabLayout />);
    const tabs = container.querySelector('[data-tabs="true"]');

    expect(tabs?.getAttribute('data-icon-color')).toBe(JSON.stringify({ default: '#B0B0B0', selected: '#EDEDED' }));
    expect(tabs?.getAttribute('data-label-style')).toBe(
      JSON.stringify({ default: { color: '#B0B0B0' }, selected: { color: '#EDEDED' } }),
    );
    expect(tabs?.getAttribute('data-tint-color')).toBe('#EDEDED');
  });

  it('mounts the native bottom accessory when active and a climb is current', () => {
    cfg.hasCurrentClimb = true;
    const { container } = render(<TabLayout />);

    const accessorySlot = container.querySelector('[data-bottom-accessory="true"]');
    expect(accessorySlot).not.toBeNull();
    expect(accessorySlot?.querySelector('[data-accessory="true"]')).not.toBeNull();
  });

  it('skips the native bottom accessory when that path is inactive', () => {
    cfg.nativeAccessoryActive = false;
    cfg.hasCurrentClimb = true;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-bottom-accessory="true"]')).toBeNull();
  });

  it('skips the empty native bottom accessory when no climb is current', () => {
    cfg.nativeAccessoryActive = true;
    cfg.hasCurrentClimb = false;

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-bottom-accessory="true"]')).toBeNull();
  });

  it('skips the native bottom accessory on a root push, where the tab bar leaves too', () => {
    // A root push/modal takes the whole tab VC off screen, so the accessory co-detaches
    // with the bar. That's the unmount that releases the backing view, and the reason
    // UIKit doesn't keep a stale glass-platter snapshot to re-present doubled on return.
    cfg.nativeAccessoryActive = true;
    cfg.hasCurrentClimb = true;
    cfg.segments = ['boards', 'create'];

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-bottom-accessory="true"]')).toBeNull();
  });

  it('keeps the native accessory host mounted across a push into a tab sub-route (#5055)', () => {
    // The accessory is a child of the iOS 26 tab bar, so unmounting it here would run
    // `setBottomAccessory:nil` with the bar still on screen and leave the docked
    // role="search" Climbs item on a stale frame — unhittable until a force-quit.
    // Assert node IDENTITY plus the mount count: presence alone passes through an
    // unmount/remount inside one commit, which is exactly the failure.
    cfg.nativeAccessoryActive = true;
    cfg.hasCurrentClimb = true;
    cfg.segments = ['(tabs)', 'discover'];

    const { container, rerender } = render(<TabLayout />);
    const host = container.querySelector('[data-bottom-accessory="true"]');
    expect(host).not.toBeNull();
    expect(accessoryMounts.count).toBe(1);

    cfg.segments = ['(tabs)', 'discover', '[playlist_uuid]'];
    rerender(<TabLayout />);

    expect(container.querySelector('[data-bottom-accessory="true"]')).toBe(host);
    expect(accessoryMounts.count).toBe(1);

    // ...and back out again.
    cfg.segments = ['(tabs)', 'discover'];
    rerender(<TabLayout />);

    expect(container.querySelector('[data-bottom-accessory="true"]')).toBe(host);
    expect(accessoryMounts.count).toBe(1);
  });

  it('hides the accessory platter on the hold and zone filter boards without unmounting its host', () => {
    // Their controls sit where the platter draws. Hidden through the native prop so the
    // host never detaches with the bar on screen (#5055).
    cfg.nativeAccessoryActive = true;
    cfg.hasCurrentClimb = true;
    cfg.segments = ['(tabs)', 'climbs'];

    const { container, rerender } = render(<TabLayout />);
    const tabs = () => container.querySelector('[data-tabs="true"]');
    const host = container.querySelector('[data-bottom-accessory="true"]');
    expect(tabs()?.getAttribute('data-bottom-accessory-hidden')).toBe('false');

    for (const route of ['holds', 'zone']) {
      cfg.segments = ['(tabs)', 'climbs', route];
      rerender(<TabLayout />);
      expect(tabs()?.getAttribute('data-bottom-accessory-hidden')).toBe('true');
      expect(container.querySelector('[data-bottom-accessory="true"]')).toBe(host);
    }

    cfg.segments = ['(tabs)', 'climbs'];
    rerender(<TabLayout />);
    expect(tabs()?.getAttribute('data-bottom-accessory-hidden')).toBe('false');
    expect(accessoryMounts.count).toBe(1);
  });

  it('keeps the Record tab lazy outside Android builds', () => {
    cfg.variant = 'material';

    render(<TabLayout />);

    expect(cfg.materialScreens.find((screen) => screen.name === 'record')?.options?.lazy).not.toBe(false);
  });

  it('eager-mounts the Record tab on Android builds', () => {
    cfg.variant = 'material';
    cfg.platformOS = 'android';

    render(<TabLayout />);

    expect(cfg.materialScreens.find((screen) => screen.name === 'record')?.options).toMatchObject({ lazy: false });
  });

  // The JS-Tabs badge value is a state marker MaterialTabBar branches its dot
  // color on — assert the shared constants (tab-badge) so producer and consumer
  // can't drift apart, and pin the wire values so a rename stays deliberate.
  it('sets the JS-Tabs Record badge to the live marker when a session is active', () => {
    cfg.variant = 'material';
    cfg.sessionId = 'session-1';

    render(<TabLayout />);

    expect(TAB_BADGE_LIVE).toBe('live');
    expect(cfg.materialScreens.find((screen) => screen.name === 'record')?.options).toMatchObject({
      tabBarBadge: TAB_BADGE_LIVE,
    });
  });

  it('sets the JS-Tabs Record badge to the connected marker when only Bluetooth is connected', () => {
    cfg.variant = 'material';
    cfg.bluetoothConnected = true;

    render(<TabLayout />);

    expect(TAB_BADGE_CONNECTED).toBe('connected');
    expect(cfg.materialScreens.find((screen) => screen.name === 'record')?.options).toMatchObject({
      tabBarBadge: TAB_BADGE_CONNECTED,
    });
  });

  // #3153: Android/iPad keep blurred tabs' native trees resident (detach off) so a
  // switch is a re-attach, not a Fabric rebuild; iOS < 26 iPhones stay on default
  // detach where freezeOnBlur actually takes effect.
  it('keeps Android tabs resident with freeze declared (#3153)', () => {
    cfg.variant = 'material';
    cfg.platformOS = 'android';

    const { container } = render(<TabLayout />);
    const materialNav = container.querySelector('[data-tabs-material="true"]');

    expect(materialNav?.getAttribute('data-detach-inactive-screens')).toBe('false');
    expect(materialNav?.getAttribute('data-freeze-on-blur')).toBe('true');
  });

  it('leaves Material-variant iPhones on default detach with freeze active (#3153)', () => {
    cfg.variant = 'material';
    cfg.platformOS = 'ios';

    const { container } = render(<TabLayout />);
    const materialNav = container.querySelector('[data-tabs-material="true"]');

    expect(materialNav?.getAttribute('data-detach-inactive-screens')).toBe('unset');
    expect(materialNav?.getAttribute('data-freeze-on-blur')).toBe('true');
  });

  it('keeps iPad shell tabs resident (#3153)', () => {
    cfg.variant = 'material';
    cfg.widthClass = 'regular';

    const { container } = render(<TabLayout />);
    const materialNav = container.querySelector('[data-tabs-material="true"]');

    expect(materialNav?.getAttribute('data-detach-inactive-screens')).toBe('false');
    expect(materialNav?.getAttribute('data-freeze-on-blur')).toBe('true');
  });

  it('keeps residency props off the iOS 26 NativeTabs path (#3153)', () => {
    cfg.variant = 'liquidGlass';
    cfg.glassCapable = true;
    cfg.platformOS = 'ios';

    const { container } = render(<TabLayout />);

    expect(container.querySelector('[data-tabs="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tabs-material="true"]')).toBeNull();
  });

  it('renders the Record badge when a session is active, in the live color', () => {
    cfg.sessionId = 'session-1';
    const { container } = render(<TabLayout />);
    const recordTrigger = container.querySelector('[data-trigger="record"]') as HTMLElement;
    const badge = recordTrigger.querySelector('[data-badge="true"]');

    expect(badge).not.toBeNull();
    expect(badge?.getAttribute('data-selected-background-color')).toBe('#FBBF24');
  });

  it('renders the Record badge when Bluetooth is connected, in the standard (success) color', () => {
    cfg.bluetoothConnected = true;
    const { container } = render(<TabLayout />);
    const recordTrigger = container.querySelector('[data-trigger="record"]') as HTMLElement;
    const badge = recordTrigger.querySelector('[data-badge="true"]');

    expect(badge).not.toBeNull();
    expect(badge?.getAttribute('data-selected-background-color')).toBe('#047857');
  });

  it('shows the live badge color when both Bluetooth is connected and a session is active — live takes priority', () => {
    cfg.bluetoothConnected = true;
    cfg.sessionId = 'session-1';
    const { container } = render(<TabLayout />);
    const recordTrigger = container.querySelector('[data-trigger="record"]') as HTMLElement;
    const badge = recordTrigger.querySelector('[data-badge="true"]');

    expect(badge).not.toBeNull();
    expect(badge?.getAttribute('data-selected-background-color')).toBe('#FBBF24');
  });

  // `NativeTabs.Trigger.Badge`'s `selectedBackgroundColor` only reaches
  // options.selectedBadgeBackgroundColor, which expo-router applies solely to the
  // ['selected','focused'] item states — so it's a no-op for the badge tint while
  // Record is NOT the focused tab (the exact moment a live-session badge needs to
  // be visible from another tab). The normal-state tint must ride the
  // navigator-level `badgeBackgroundColor` prop instead.
  it('sets the navigator-level badgeBackgroundColor to the live color so the unfocused badge tint is correct', () => {
    cfg.sessionId = 'session-1';
    const { container } = render(<TabLayout />);
    const tabs = container.querySelector('[data-tabs="true"]');

    expect(tabs?.getAttribute('data-badge-background-color')).toBe('#FBBF24');
  });

  it('sets the navigator-level badgeBackgroundColor to the standard (success) color when only Bluetooth is connected', () => {
    cfg.bluetoothConnected = true;
    const { container } = render(<TabLayout />);
    const tabs = container.querySelector('[data-tabs="true"]');

    expect(tabs?.getAttribute('data-badge-background-color')).toBe('#047857');
  });

  // `badgeBackgroundColor` above is a navigator-wide DEFAULT: it tints every
  // trigger's badge. That's only correct while Record owns the sole badge, so lock
  // the invariant here — a second badged trigger would silently inherit Record's
  // session color, and this failing test is the signal to move the color onto
  // per-trigger styling instead.
  it('keeps Record as the only badged trigger (the navigator badge color is a shared default)', () => {
    cfg.bluetoothConnected = true;
    cfg.sessionId = 'session-1';
    const { container } = render(<TabLayout />);
    const badges = container.querySelectorAll('[data-badge="true"]');

    expect(badges).toHaveLength(1);
    expect(badges[0].closest('[data-trigger]')?.getAttribute('data-trigger')).toBe('record');
  });
});
