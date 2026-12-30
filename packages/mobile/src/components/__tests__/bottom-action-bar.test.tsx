// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { flattenStyle } from '../../../test/flatten-style';
import type { ButtonProps } from '../Button.types';

const buttonCalls = vi.hoisted(() => ({ props: [] as ButtonProps[] }));
const device = vi.hoisted(() => ({ fontScale: 1, os: 'ios', keyboard: 0, bottomInset: 34, insetReads: 0 }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return device.os;
    },
    select: (options: Record<string, unknown>) => options.ios ?? options.default,
  },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) =>
    createElement('div', { 'data-style': JSON.stringify(style ?? null), 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: device.fontScale }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => {
    device.insetReads += 1;
    return { top: 0, left: 0, right: 0, bottom: device.bottomInset };
  },
}));
vi.mock('../../hooks/use-keyboard-height', () => ({
  useKeyboardHeight: (enabled: boolean) => (enabled ? device.keyboard : 0),
}));
vi.mock('../Button', () => ({
  Button: (props: ButtonProps) => {
    buttonCalls.props.push(props);
    return createElement('button', { 'data-variant': props.variant }, props.title);
  },
}));
// In a sheet the bar draws BottomActionButton (RN owns the touch on iOS).
const sheetButtonTitles = vi.hoisted(() => [] as string[]);
vi.mock('../BottomActionButton', () => ({
  BottomActionButton: (props: ButtonProps) => {
    sheetButtonTitles.push(props.title);
    buttonCalls.props.push(props);
    return createElement('button', { 'data-variant': props.variant }, props.title);
  },
}));
const suggestedCalls = vi.hoisted(() => [] as { title: string; style?: unknown }[]);
vi.mock('../SuggestedActionButton', () => ({
  SuggestedActionButton: (props: { title: string; style?: unknown }) => {
    suggestedCalls.push(props);
    return createElement('button', { 'data-variant': 'suggested' }, props.title);
  },
}));
vi.mock('../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../../providers/theme-provider', async () => {
  const { makeThemeMock } = await import('../../test/theme-mock');
  const theme = makeThemeMock();
  return { useTheme: () => theme };
});

import { BottomActionBar, type BottomActionBarProps } from '../BottomActionBar';
import {
  BOTTOM_ACTION_HEIGHT,
  BOTTOM_ACTION_MAX_FONT_SCALE,
  bottomActionHeight,
  bottomActionRowHeight,
} from '../bottom-action-metrics';
import { spacing } from '../../theme/tokens';

const allow = { title: 'Allow', onPress: vi.fn() };
const deny = { title: 'No thanks', onPress: vi.fn() };

function renderBar(props: Partial<BottomActionBarProps> = {}) {
  return render(createElement(BottomActionBar, { placement: 'screen', actions: [allow, deny], ...props }));
}

function buttonStyle(title: string): Record<string, unknown> {
  const call = buttonCalls.props.find((props) => props.title === title);
  expect(call, `no Button rendered with title ${title}`).toBeDefined();
  return flattenStyle(call?.style);
}

function rootStyle(container: HTMLElement): Record<string, unknown> {
  const root = container.firstElementChild;
  return flattenStyle(JSON.parse(root?.getAttribute('data-style') ?? 'null'));
}

beforeEach(() => {
  buttonCalls.props.length = 0;
  sheetButtonTitles.length = 0;
  suggestedCalls.length = 0;
  Object.assign(device, { fontScale: 1, os: 'ios', keyboard: 0, bottomInset: 34, insetReads: 0 });
});

describe('BottomActionBar, a decision screen', () => {
  it('stacks equal answers as same-size filled buttons, in reading order', () => {
    renderBar();
    expect(buttonCalls.props.map((props) => props.title)).toEqual(['Allow', 'No thanks']);
    expect(buttonCalls.props.map((props) => props.variant)).toEqual(['filled', 'filled']);
    expect(buttonStyle('Allow')).toEqual(buttonStyle('No thanks'));
    expect(buttonStyle('Allow').alignSelf).toBe('stretch');
    expect(buttonStyle('Allow').height).toBe(BOTTOM_ACTION_HEIGHT);
  });

  it('stacks an emphasised first answer filled over a tonal one, both full width', () => {
    renderBar({ emphasis: 'first' });
    expect(buttonCalls.props.map((props) => props.title)).toEqual(['Allow', 'No thanks']);
    expect(buttonCalls.props.map((props) => props.variant)).toEqual(['filled', 'tonal']);
    expect(buttonStyle('Allow')).toEqual(buttonStyle('No thanks'));
    expect(buttonStyle('Allow').alignSelf).toBe('stretch');
  });

  it('sits above the home indicator, with its own gutter', () => {
    const { container } = renderBar();
    const style = rootStyle(container);
    expect(style.paddingBottom).toBe(34 + spacing[2]);
    expect(style.paddingHorizontal).toBe(spacing[6]);
  });

  it('keeps a floor under the buttons on a phone with no bottom inset', () => {
    device.bottomInset = 0;
    const { container } = renderBar();
    expect(rootStyle(container).paddingBottom).toBe(spacing[4] + spacing[2]);
  });

  it('ignores the keyboard unless asked, since a decision screen has no inputs', () => {
    device.keyboard = 300;
    const { container } = renderBar();
    expect(rootStyle(container).paddingBottom).toBe(34 + spacing[2]);
  });

  it('rides above the keyboard when keyboard-aware', () => {
    device.keyboard = 300;
    const { container } = renderBar({ keyboardAware: true });
    expect(rootStyle(container).paddingBottom).toBe(300 + spacing[2]);
  });

  it('adds the navigation bar back over an Android keyboard', () => {
    Object.assign(device, { os: 'android', keyboard: 280, bottomInset: 24 });
    const { container } = renderBar({ keyboardAware: true });
    expect(rootStyle(container).paddingBottom).toBe(280 + 24 + spacing[2]);
  });

  it('caps every label at the bar height it reserves', () => {
    device.fontScale = 2;
    renderBar();
    expect(buttonCalls.props.every((props) => props.maxFontSizeMultiplier === BOTTOM_ACTION_MAX_FONT_SCALE)).toBe(true);
    expect(buttonStyle('Allow').height).toBe(bottomActionHeight(2));
    expect(bottomActionHeight(2)).toBe(bottomActionHeight(BOTTOM_ACTION_MAX_FONT_SCALE));
  });
});

describe('BottomActionBar, the touch owner', () => {
  it('draws the plain Button on a screen and BottomActionButton in a sheet', () => {
    renderBar();
    expect(buttonCalls.props.map((props) => props.title)).toEqual(['Allow', 'No thanks']);
    expect(sheetButtonTitles).toEqual([]);

    renderBar({ placement: 'sheet' });
    expect(sheetButtonTitles).toEqual(['Allow', 'No thanks']);
  });
});

describe('BottomActionBar, a sheet footer', () => {
  const attempt = { title: 'Attempt', onPress: vi.fn() };
  const save = { title: 'Save', onPress: vi.fn(), loading: true };

  it('adds no padding of its own: the sheet footer applies it', () => {
    const { container } = renderBar({ placement: 'sheet', layout: 'row', actions: [attempt, save] });
    expect(container.firstElementChild?.getAttribute('data-style')).toBe('null');
    // Nor does it read the safe area, so it renders wherever the sheet does.
    expect(device.insetReads).toBe(0);
  });

  it('gives an emphasised last action the filled look and twice the width', () => {
    renderBar({ placement: 'sheet', layout: 'row', emphasis: 'last', actions: [attempt, save] });
    expect(buttonCalls.props.map((props) => props.variant)).toEqual(['tonal', 'filled']);
    expect(buttonStyle('Attempt').flex).toBe(1);
    expect(buttonStyle('Save').flex).toBe(2);
    expect(buttonCalls.props[1].loading).toBe(true);
  });

  it('fills no answer to a question about a fact', () => {
    renderBar({ layout: 'row', emphasis: 'none', actions: [attempt, save] });
    expect(buttonCalls.props.map((props) => props.variant)).toEqual(['tonal', 'tonal']);
    const [first, second] = buttonCalls.props.map(({ style }) => flattenStyle(style));
    expect(first).toEqual(second);
  });

  it('gives an emphasised first action the filled look and twice the width', () => {
    renderBar({ placement: 'sheet', layout: 'row', emphasis: 'first', actions: [save, attempt] });
    expect(buttonCalls.props.map((props) => props.variant)).toEqual(['filled', 'tonal']);
    expect(buttonStyle('Save').flex).toBe(2);
    expect(buttonStyle('Attempt').flex).toBe(1);
  });

  it('lets a lone action fill the row', () => {
    renderBar({ placement: 'sheet', layout: 'row', emphasis: 'last', actions: [save] });
    expect(buttonStyle('Save').flex).toBe(1);
  });

  it('reserves the error slot before an error exists, so the buttons never move', () => {
    const { container, rerender } = renderBar({ placement: 'sheet', reserveErrorSlot: true, actions: [save] });
    expect(container.querySelector('[data-testid="bottom-action-error-slot"]')).not.toBeNull();
    rerender(
      createElement(BottomActionBar, { placement: 'sheet', reserveErrorSlot: true, error: 'Offline', actions: [save] }),
    );
    expect(container.textContent).toContain('Offline');
  });

  it('lays out no error slot when none is reserved and there is no error', () => {
    const { container } = renderBar();
    expect(container.querySelector('[data-testid="bottom-action-error-slot"]')).toBeNull();
  });

  it('keeps a note directly above the actions', () => {
    const { container } = renderBar({ placement: 'sheet', note: createElement('span', null, 'note'), actions: [save] });
    expect(container.querySelector('[data-testid="bottom-action-note"]')?.textContent).toBe('note');
  });
});

describe('BottomActionBar, a suggested answer', () => {
  const attempt = { title: 'Attempt', onPress: vi.fn() };
  const send = { title: 'Send', onPress: vi.fn(), suggested: true };

  it.each(['screen', 'sheet'] as const)(
    'draws it dashed in a %s bar and leaves the other answer alone',
    (placement) => {
      const { container } = renderBar({ placement, layout: 'row', actions: [attempt, send] });
      const variants = [...container.querySelectorAll('button')].map((button) => button.getAttribute('data-variant'));
      expect(variants).toEqual(['filled', 'suggested']);
      expect(flattenStyle(suggestedCalls.at(-1)?.style as never)).toMatchObject({
        flex: 1,
        height: BOTTOM_ACTION_HEIGHT,
      });
    },
  );

  it('is not filled even where it holds the primary slot, and keeps its width', () => {
    const { container } = renderBar({ layout: 'row', emphasis: 'last', actions: [attempt, send] });
    expect(container.querySelectorAll('[data-variant="filled"]')).toHaveLength(0);
    expect(flattenStyle(suggestedCalls.at(-1)?.style as never).flex).toBe(2);
  });
});

describe('bottomActionRowHeight', () => {
  it('is one button side by side, and every button with its gap once the row stacks', () => {
    expect(bottomActionRowHeight(1, 2)).toBe(BOTTOM_ACTION_HEIGHT);
    expect(bottomActionRowHeight(2, 2)).toBe(2 * bottomActionHeight(2) + 8);
  });
});
