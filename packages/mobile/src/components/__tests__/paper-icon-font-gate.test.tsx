// @vitest-environment jsdom
// Exercise installed Paper components: their built-in selected/back glyphs bypass
// settings.icon, so a prop-only Paper stub would miss this regression.
import { createRequire } from 'node:module';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fontState = vi.hoisted(() => ({
  ready: false,
  rtl: false,
  platform: 'android',
  listeners: new Set<() => void>(),
  rawPaperIcon: vi.fn(),
}));

vi.mock('react-native', () => {
  function host(tag: string) {
    return ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      accessibilityState,
      ...props
    }: Record<string, unknown>) =>
      createElement(
        tag,
        {
          onClick: disabled ? undefined : onPress,
          disabled,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-selected': (accessibilityState as { selected?: boolean } | undefined)?.selected,
          'aria-disabled': disabled || undefined,
          'aria-hidden':
            props['aria-hidden'] ??
            props.accessibilityElementsHidden ??
            (props.importantForAccessibility === 'no-hide-descendants' || undefined),
        },
        typeof children === 'function'
          ? children({ pressed: false, hovered: false, focused: false })
          : (children as ReactNode),
      );
  }
  class AnimatedValue {
    constructor(public value: number) {}
    setValue(value: number) {
      this.value = value;
    }
    interpolate() {
      return this.value;
    }
    addListener() {
      return 'listener';
    }
    removeListener() {}
    removeAllListeners() {}
    stopAnimation() {}
  }
  const View = host('div');
  const Text = host('span');
  const animation = () => ({ start: () => {}, stop: () => {} });
  return {
    View,
    Text,
    Pressable: host('button'),
    Image: Object.assign(host('img'), { resolveAssetSource: () => ({ uri: '' }) }),
    Animated: {
      Value: AnimatedValue,
      View,
      Text,
      createAnimatedComponent: (component: unknown) => component,
      timing: animation,
      parallel: animation,
      sequence: animation,
      event: () => () => {},
    },
    Easing: {
      bezier: () => (value: number) => value,
      linear: (value: number) => value,
      ease: (value: number) => value,
      inOut: (fn: unknown) => fn,
      out: (fn: unknown) => fn,
    },
    Platform: {
      get OS() {
        return fontState.platform;
      },
      Version: 36,
      select: (choices: Record<string, unknown>) => choices[fontState.platform] ?? choices.default,
      constants: { reactNativeVersion: { minor: 88 } },
    },
    I18nManager: { getConstants: () => ({ isRTL: fontState.rtl }), isRTL: false },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (colors: unknown) => colors,
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
      compose: (first: unknown, second: unknown) => [first, second],
      hairlineWidth: 1,
      absoluteFillObject: {},
      absoluteFill: {},
    },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove() {} }),
    },
    Dimensions: {
      get: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
      addEventListener: () => ({ remove() {} }),
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
    PixelRatio: { get: () => 1, getFontScale: () => 1, roundToNearestPixel: (value: number) => value },
  };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-reanimated', async () => {
  const { View } = await import('react-native');
  return {
    default: { View, createAnimatedComponent: (component: unknown) => component },
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => ({ value }),
    withSpring: (value: unknown) => value,
  };
});
vi.mock('../../lib/material-design-icon-font', () => ({
  isMaterialDesignIconFontReady: () => fontState.ready,
  subscribeToMaterialDesignIconFont: (listener: () => void) => {
    fontState.listeners.add(listener);
    return () => fontState.listeners.delete(listener);
  },
  loadMaterialDesignIconFont: () => Promise.resolve(),
}));
vi.mock('@react-native-vector-icons/material-design-icons', () => ({
  MaterialDesignIcons: ({
    name,
    size,
    color,
    'aria-hidden': ariaHidden,
  }: {
    name: string;
    size: number;
    color: string;
    'aria-hidden'?: boolean;
  }) => {
    if (!fontState.ready) {
      throw new Error('The pack mounted before font registration');
    }
    return createElement(
      'span',
      { 'data-glyph': name, 'data-size': size, 'data-color': color, 'aria-hidden': ariaHidden },
      '\u{F012C}',
    );
  },
}));
vi.mock('../../../node_modules/react-native-paper/lib/module/components/MaterialCommunityIcon.js', () => ({
  default: () => {
    fontState.rawPaperIcon();
    throw new Error('Paper bypassed the configured icon renderer');
  },
  accessibilityProps: { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' },
}));
vi.mock('react-native-paper', async () => {
  const [chip, action, back, icon, badge, header, content] = await Promise.all([
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Chip/Chip',
    ),
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Appbar/AppbarAction',
    ),
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Appbar/AppbarBackAction',
    ),
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Icon',
    ),
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Badge',
    ),
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Appbar/AppbarHeader',
    ),
    vi.importActual<{ default: ComponentType<Record<string, unknown>> }>(
      '../../../node_modules/react-native-paper/lib/module/components/Appbar/AppbarContent',
    ),
  ]);
  return {
    Chip: chip.default,
    Appbar: { Action: action.default, BackAction: back.default, Header: header.default, Content: content.default },
    Icon: icon.default,
    Badge: badge.default,
    Menu: () => null,
  };
});
vi.mock('../Stepper', () => ({ Stepper: () => null }));
vi.mock('../SwitchRow', () => ({ SwitchRow: () => null }));
vi.mock('../queue-control/RestLengthPicker', () => ({ RestLengthPicker: () => null }));
vi.mock('../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children) }));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'material',
    m3: { onSecondaryContainer: '#222233', onSurfaceDisabled: '#888899' },
    brandColors: { primaryFill: '#7855FF', onPrimary: '#FFFFFF' },
    systemColors: { secondaryLabel: '#C9C2D4' },
  }),
}));

const nativeBoundary = await import('react-native');
const testRequire = createRequire(import.meta.url);
const paperRequire = createRequire(testRequire.resolve('react-native-paper/package.json'));
vi.doMock(paperRequire.resolve('react-native'), () => nativeBoundary);

const { Provider: SettingsProvider } = await vi.importActual<{
  Provider: ComponentType<{ children?: ReactNode; value: unknown }>;
}>('../../../node_modules/react-native-paper/lib/module/core/settings.js');
const { Appbar } = await import('react-native-paper');
const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
const { MaterialAppbarBackAction } = await import('../chrome/MaterialAppbarBackAction');
const { Chip } = await import('../session-screen/pre-session/generator-controls');
const { CapsuleChip } = await import('../filter-capsules/CapsuleChips.web');

type SettingsIconProps = { name: string; size: number; color: string };
const settings = {
  icon: ({ name, size, color }: SettingsIconProps) => (
    <MaterialDesignIcon name={name as 'check'} size={size} color={color} />
  ),
};

function withSettings(children: ReactNode) {
  return <SettingsProvider value={settings}>{children}</SettingsProvider>;
}
function registerFont() {
  act(() => {
    fontState.ready = true;
    for (const listener of fontState.listeners) {
      listener();
    }
  });
}

beforeEach(() => {
  fontState.ready = false;
  fontState.rtl = false;
  fontState.platform = 'android';
  fontState.rawPaperIcon.mockClear();
});

describe('Paper internal glyph font gates', () => {
  it.each([false, true])(
    'waits for selected workout chip registration, preserving disabled=%s and tint',
    (disabled) => {
      const onPress = vi.fn();
      const chip = render(withSettings(<Chip label="Sent" selected disabled={disabled} onPress={onPress} />));
      expect(chip.container.querySelector('[data-glyph]')).toBeNull();
      expect(fontState.rawPaperIcon).not.toHaveBeenCalled();
      registerFont();
      const glyph = chip.container.querySelector('[data-glyph="check"]');
      expect(glyph?.getAttribute('data-color')).toBe(disabled ? '#888899' : '#222233');
      expect(glyph?.getAttribute('data-size')).toBe('18');
      expect(glyph?.getAttribute('aria-hidden')).toBe('true');
      const button = chip.getByRole('button', { name: 'Sent' });
      expect(button.getAttribute('aria-selected')).toBe('true');
      fireEvent.click(button);
      expect(onPress).toHaveBeenCalledTimes(disabled ? 0 : 1);
    },
  );

  it('routes a selected web capsule without an icon through the gate and retains its selected tint', () => {
    const chip = render(withSettings(<CapsuleChip label="Sent" selected onPress={() => {}} />));
    expect(chip.container.querySelector('[data-glyph]')).toBeNull();
    expect(fontState.rawPaperIcon).not.toHaveBeenCalled();
    registerFont();
    expect(chip.container.querySelector('[data-glyph="check"]')?.getAttribute('data-color')).toBe('#FFFFFF');
    expect(chip.getByRole('button', { name: 'Sent' })).not.toBeNull();
  });

  it('keeps a supplied capsule icon and hides its automatic selected check', () => {
    const chip = render(
      withSettings(<CapsuleChip label="Filter" icon="filter" selected iconOnly onPress={() => {}} />),
    );
    expect(fontState.rawPaperIcon).not.toHaveBeenCalled();
    registerFont();
    expect(chip.container.querySelector('[data-glyph="filter"]')).not.toBeNull();
    expect(chip.container.querySelector('[data-glyph="check"]')).toBeNull();
  });

  it("retains Paper's bundled iOS back chevron without waiting for the icon font", () => {
    fontState.platform = 'ios';
    const back = render(
      withSettings(
        <Appbar.Header>
          <MaterialAppbarBackAction accessibilityLabel="Go back" onPress={() => {}} />
          <Appbar.Content title="Playlist" />
        </Appbar.Header>,
      ),
    );
    expect(back.container.querySelector('img')).not.toBeNull();
    expect(back.container.querySelector('[data-glyph]')).toBeNull();
    expect(fontState.rawPaperIcon).not.toHaveBeenCalled();
    expect(back.getByRole('button', { name: 'Go back' })).not.toBeNull();
  });

  it.each([false, true])('gates the real Paper app-bar action and preserves RTL=%s, label and press', (rtl) => {
    fontState.rtl = rtl;
    const onPress = vi.fn();
    const back = render(
      withSettings(
        <Appbar.Header>
          <MaterialAppbarBackAction accessibilityLabel="Go back" onPress={onPress} color="#112233" />
          <Appbar.Content title="Playlist" />
        </Appbar.Header>,
      ),
    );
    expect(back.container.querySelector('[data-glyph]')).toBeNull();
    expect(fontState.rawPaperIcon).not.toHaveBeenCalled();
    fireEvent.click(back.getByRole('button', { name: 'Go back' }));
    expect(onPress).toHaveBeenCalledOnce();
    registerFont();
    const glyph = back.container.querySelector(`[data-glyph="${rtl ? 'arrow-right' : 'arrow-left'}"]`);
    expect(glyph?.getAttribute('data-size')).toBe('24');
    expect(glyph?.getAttribute('data-color')).toBe('#112233');
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(glyph!.compareDocumentPosition(back.getByText('Playlist')) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });
});
