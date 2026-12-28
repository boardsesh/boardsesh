// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { flattenStyle } from '../../../test/flatten-style';
import type { ButtonProps } from '../Button.types';

const buttonCalls = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
// The OS text scale the component reads. Every test but the Dynamic-Type one
// leaves it at 1.
const screen = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({
    children,
    style,
    testID,
    accessibilityRole,
    accessibilityLiveRegion,
  }: {
    children?: ReactNode;
    style?: unknown;
    testID?: string;
    accessibilityRole?: string;
    accessibilityLiveRegion?: string;
  }) =>
    createElement(
      'div',
      {
        'data-style': JSON.stringify(style ?? null),
        'data-testid': testID,
        'data-a11y-role': accessibilityRole,
        'data-a11y-live': accessibilityLiveRegion,
      },
      children,
    ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: screen.fontScale }),
}));

// Capture what the native Button primitive is handed — the 1:2 split lives in
// the style it receives, not in anything it renders.
vi.mock('../Button', () => ({
  Button: (props: ButtonProps) => {
    buttonCalls.props.push(props as unknown as Record<string, unknown>);
    return createElement('button', { 'data-variant': props.variant }, props.title);
  },
}));

vi.mock('../Text', () => ({
  Text: ({ children, color }: { children?: ReactNode; color?: unknown }) =>
    createElement('span', { 'data-color': String(color) }, children),
}));

vi.mock('../Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }),
}));

vi.mock('../../providers/theme-provider', async () => {
  const { makeThemeMock } = await import('../../test/theme-mock');
  const theme = makeThemeMock();
  return { useTheme: () => theme };
});

// The bar reads neither in a sheet; stubbed only so their modules load here.
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('../../hooks/use-keyboard-height', () => ({ useKeyboardHeight: () => 0 }));

import { BottomActionBar, type BottomAction } from '../BottomActionBar';
import {
  TICK_ACTION_HEIGHT,
  TICK_ACTION_MAX_FONT_SCALE,
  TICK_ERROR_SLOT_HEIGHT,
  tickActionHeight,
} from '../tick/tick-sheet-metrics';
import { brandColors } from '../../theme/colors';

type TickBarProps = {
  primary?: BottomAction;
  secondary?: BottomAction;
  error?: string | null;
  note?: ReactNode;
};

/**
 * The bar exactly as the tick sheet configures it (LogAscentSheetView): in the
 * sheet's footer, side by side, the last action (Save) emphasised, the error
 * slot always laid out. These are the TickActionBar assertions it replaced.
 */
function renderBar({ primary = { title: 'Send', onPress: vi.fn() }, secondary, error, note }: TickBarProps = {}) {
  return render(
    createElement(BottomActionBar, {
      placement: 'sheet',
      layout: 'row',
      emphasis: 'last',
      reserveErrorSlot: true,
      actions: secondary ? [secondary, primary] : [primary],
      error,
      note,
    }),
  );
}

function styleOf(container: HTMLElement, testID: string): Record<string, unknown> {
  const node = container.querySelector(`[data-testid="${testID}"]`);
  return flattenStyle(JSON.parse(node?.getAttribute('data-style') ?? 'null'));
}

describe('BottomActionBar in the tick sheet', () => {
  beforeEach(() => {
    buttonCalls.props.length = 0;
    screen.fontScale = 1;
  });

  // The style each Button was handed, by role. Reading the spy by index breaks
  // the moment a render order or a render count changes; the title is what the
  // assertion actually means.
  function buttonStyle(title: string): Record<string, unknown> {
    const call = buttonCalls.props.find((props) => props.title === title);
    expect(call, `no Button rendered with title ${title}`).toBeDefined();
    return flattenStyle(call?.style);
  }

  it('gives the primary twice the secondary width when both are present', () => {
    renderBar({ secondary: { title: 'Attempt', onPress: vi.fn() } });

    const [secondary, primary] = buttonCalls.props;
    expect(secondary.title).toBe('Attempt');
    expect(flattenStyle(secondary.style).flex).toBe(1);
    expect(primary.title).toBe('Send');
    expect(flattenStyle(primary.style).flex).toBe(2);
  });

  it('draws Attempt tonal and Save filled, both large', () => {
    renderBar({ secondary: { title: 'Attempt', onPress: vi.fn() } });

    expect(buttonCalls.props.map((props) => [props.title, props.variant, props.size])).toEqual([
      ['Attempt', 'tonal', 'large'],
      ['Send', 'filled', 'large'],
    ]);
  });

  it('fills the bar with the primary when there is no secondary', () => {
    renderBar();

    expect(buttonCalls.props).toHaveLength(1);
    expect(flattenStyle(buttonCalls.props[0].style).flex).toBe(1);
  });

  it('reserves the error slot when there is no error, so a failed save never moves the buttons', () => {
    const atRest = renderBar();
    const restSlot = styleOf(atRest.container, 'bottom-action-error-slot');
    const restRow = styleOf(atRest.container, 'bottom-action-buttons');
    expect(restSlot.minHeight).toBe(TICK_ERROR_SLOT_HEIGHT);
    expect(atRest.container.querySelector('[data-testid="bottom-action-error-slot"]')?.childNodes).toHaveLength(0);

    const failed = renderBar({ error: "Couldn't save your tick" });
    expect(styleOf(failed.container, 'bottom-action-error-slot')).toEqual(restSlot);
    expect(styleOf(failed.container, 'bottom-action-buttons')).toEqual(restRow);
  });

  it('holds its shape when the keyboard squeezes the column', () => {
    // ModalSheet pads the bottom by the keyboard height INSIDE a fixed-height
    // column, so everything above competes for what is left. Not this row.
    const { container } = renderBar();
    const row = styleOf(container, 'bottom-action-buttons');

    expect(row.flexShrink).toBe(0);
    expect(row.alignItems).toBe('center');
    expect(row.minHeight).toBe(TICK_ACTION_HEIGHT);
  });

  it('keeps an optional full-width note before the reserved error and terminal actions', () => {
    const { container } = renderBar({ note: createElement('textarea', { 'aria-label': 'Comment' }) });
    const note = container.querySelector('[data-testid="bottom-action-note"]');
    expect(note?.querySelector('textarea')).not.toBeNull();
    expect(note?.nextElementSibling?.getAttribute('data-testid')).toBe('bottom-action-error-slot');
    expect(note?.nextElementSibling?.nextElementSibling?.getAttribute('data-testid')).toBe('bottom-action-buttons');
    expect(styleOf(container, 'bottom-action-note')).toMatchObject({ flexDirection: 'row', flexShrink: 0 });
  });

  it('pins both buttons to one height, so the tonal and filled pills cannot measure apart', () => {
    renderBar({ secondary: { title: 'Attempt', onPress: vi.fn() } });

    expect(buttonStyle('Attempt').height).toBe(TICK_ACTION_HEIGHT);
    expect(buttonStyle('Send').height).toBe(TICK_ACTION_HEIGHT);
  });

  it('pins the height of a lone primary too', () => {
    renderBar();

    expect(buttonStyle('Send').height).toBe(TICK_ACTION_HEIGHT);
  });

  it('grows the shared height with the OS text scale, and still shares it', () => {
    screen.fontScale = 2;
    renderBar({ secondary: { title: 'Attempt', onPress: vi.fn() } });

    const grown = tickActionHeight(2);
    expect(grown).toBeGreaterThan(TICK_ACTION_HEIGHT);
    expect(buttonStyle('Attempt').height).toBe(grown);
    expect(buttonStyle('Send').height).toBe(grown);
  });

  it.each([
    { fontScale: 1.29, order: ['Attempt', 'Send'], flex: [1, 2] },
    { fontScale: 1.3, order: ['Send', 'Attempt'], flex: [undefined, undefined] },
    { fontScale: 2, order: ['Send', 'Attempt'], flex: [undefined, undefined] },
  ])('at $fontScale× text draws $order, full width once the row stacks', ({ fontScale, order, flex }) => {
    screen.fontScale = fontScale;
    const { container } = renderBar({ secondary: { title: 'Attempt', onPress: vi.fn() } });

    const drawn = Array.from(container.querySelectorAll('button'), (button) => button.textContent);
    expect(drawn).toEqual(order);
    expect(order.map((title) => buttonStyle(title).flex)).toEqual(flex);
  });

  it('is 48pt tall, and caps both labels at 1.3x Dynamic Type so they fit it', () => {
    renderBar({ secondary: { title: 'Attempt', onPress: vi.fn() } });
    expect(buttonStyle('Send').height).toBe(48);
    const capOf = (title: string) => buttonCalls.props.find((props) => props.title === title)?.maxFontSizeMultiplier;
    expect(capOf('Attempt')).toBe(TICK_ACTION_MAX_FONT_SCALE);
    expect(capOf('Send')).toBe(TICK_ACTION_MAX_FONT_SCALE);
    expect(TICK_ACTION_MAX_FONT_SCALE).toBe(1.3);
  });

  it('announces a failure: these used to go through showToast, which announced', () => {
    // On the ALWAYS-mounted slot, not on the message — a live region that mounts
    // with its content is announced inconsistently, and moving it would give up
    // the reserved height that keeps the buttons still on a failed save.
    for (const props of [{}, { error: "Couldn't save your tick" }]) {
      const { container } = renderBar(props);
      const slot = container.querySelector('[data-testid="bottom-action-error-slot"]');
      expect(slot?.getAttribute('data-a11y-role')).toBe('alert');
      expect(slot?.getAttribute('data-a11y-live')).toBe('assertive');
    }
  });

  it('prints the failure in the brand error colour', () => {
    const { container } = renderBar({ error: "Couldn't save your tick" });

    const message = container.querySelector('[data-testid="bottom-action-error-slot"] span');
    expect(message?.textContent).toBe("Couldn't save your tick");
    expect(message?.getAttribute('data-color')).toBe(brandColors.error);
    expect(container.querySelector('[data-icon="warning"]')).not.toBeNull();
  });
});
