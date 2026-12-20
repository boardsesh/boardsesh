// @vitest-environment jsdom
vi.mock('../../AccessibleBottomSheetTextInput', async () => {
  const { BottomSheetTextInput } = await import('@expo/ui/community/bottom-sheet');
  return { AccessibleBottomSheetTextInput: BottomSheetTextInput };
});
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, forwardRef, useEffect, useImperativeHandle, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Okhsl } from '../../../lib/okhsl';

type ResponderEvent = { nativeEvent: { pageX: number } };
type ResponderConfig = {
  onPanResponderGrant?: (event: ResponderEvent) => void;
  onPanResponderMove?: (event: ResponderEvent, gestureState: { moveX: number }) => void;
  onPanResponderRelease?: (event: ResponderEvent) => void;
  onPanResponderTerminate?: (event: ResponderEvent) => void;
};
type MeasureCallback = (x: number, y: number, width: number, height: number, pageX: number, pageY: number) => void;

const responderHarness = vi.hoisted(() => ({
  configsByLabel: {} as Record<string, ResponderConfig>,
  deferMeasurements: false,
  measurementCallbacks: [] as MeasureCallback[],
  measurementCallCount: 0,
  mountGesture: null as { label: string; grantPageX: number; releasePageX: number } | null,
  trackLayoutCallbacks: new Set<() => void>(),
  sliderRenderCounts: {} as Record<string, number>,
}));
const okhslHarness = vi.hoisted(() => ({ conversionCount: 0 }));

type ViewHandle = {
  measure: (callback: MeasureCallback) => void;
};
type ViewMockProps = {
  accessible?: boolean;
  accessibilityLabel?: string;
  accessibilityValue?: { text?: string };
  children?: ReactNode;
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  onLayout?: () => void;
  onPanResponderGrant?: ResponderConfig['onPanResponderGrant'];
  onPanResponderMove?: ResponderConfig['onPanResponderMove'];
  onPanResponderRelease?: ResponderConfig['onPanResponderRelease'];
  onPanResponderTerminate?: ResponderConfig['onPanResponderTerminate'];
};

vi.mock('react-native', () => {
  const View = forwardRef<ViewHandle, ViewMockProps>(function View(
    {
      accessible,
      accessibilityLabel,
      accessibilityValue,
      children,
      onAccessibilityAction,
      onLayout,
      onPanResponderGrant,
      onPanResponderMove,
      onPanResponderRelease,
      onPanResponderTerminate,
    },
    ref,
  ) {
    useEffect(() => {
      if (!onLayout) {
        return;
      }
      responderHarness.trackLayoutCallbacks.add(onLayout);
      return () => {
        responderHarness.trackLayoutCallbacks.delete(onLayout);
      };
    }, [onLayout]);
    useEffect(() => {
      const mountGesture = responderHarness.mountGesture;
      if (mountGesture === null || !accessible || accessibilityLabel !== mountGesture.label) {
        return;
      }
      responderHarness.mountGesture = null;
      onPanResponderGrant?.({ nativeEvent: { pageX: mountGesture.grantPageX } });
      onPanResponderRelease?.({ nativeEvent: { pageX: mountGesture.releasePageX } });
    }, [accessibilityLabel, accessible, onPanResponderGrant, onPanResponderRelease]);
    useImperativeHandle(
      ref,
      () => ({
        measure: (callback) => {
          responderHarness.measurementCallCount += 1;
          if (responderHarness.deferMeasurements) {
            responderHarness.measurementCallbacks.push(callback);
          } else {
            callback(0, 0, 300, 14, 0, 0);
          }
        },
      }),
      [],
    );
    if (accessible && accessibilityLabel) {
      responderHarness.configsByLabel[accessibilityLabel] = {
        onPanResponderGrant,
        onPanResponderMove,
        onPanResponderRelease,
        onPanResponderTerminate,
      };
      responderHarness.sliderRenderCounts[accessibilityLabel] =
        (responderHarness.sliderRenderCounts[accessibilityLabel] ?? 0) + 1;
    }
    return createElement(
      'div',
      {
        'data-accessibility-label': accessibilityLabel,
        'data-accessibility-value': accessibilityValue?.text,
        onDoubleClick: onAccessibilityAction
          ? () => onAccessibilityAction({ nativeEvent: { actionName: 'increment' } })
          : undefined,
      },
      children,
    );
  });

  return {
    PanResponder: {
      create: (config: ResponderConfig) => ({ panHandlers: config }),
    },
    StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
    View,
  };
});

vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetTextInput: ({
    accessibilityLabel,
    onChangeText,
    value,
  }: {
    accessibilityLabel?: string;
    onChangeText?: (nextValue: string) => void;
    value?: string;
  }) =>
    createElement('input', {
      'aria-label': accessibilityLabel,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
      value,
    }),
}));

type SvgMockProps = {
  children?: ReactNode;
  id?: string;
  offset?: number;
  stopColor?: string;
};

vi.mock('react-native-svg', () => ({
  default: ({ children }: SvgMockProps) => createElement('svg', null, children),
  Defs: ({ children }: SvgMockProps) => createElement('defs', null, children),
  LinearGradient: ({ children, id }: SvgMockProps) => createElement('g', { 'data-gradient': id ?? '' }, children),
  Rect: () => createElement('rect'),
  Stop: ({ offset, stopColor }: SvgMockProps) =>
    createElement('i', {
      'data-color': stopColor ?? '',
      'data-offset': String(offset ?? ''),
      'data-stop': 'true',
    }),
}));

vi.mock('../../Text', () => ({
  Text: ({ children, color }: { children?: ReactNode; color?: string }) =>
    createElement('span', { 'data-color': color }, children),
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: {
      background: '#ffffff',
      fill: '#eeeeee',
      label: '#111111',
      secondaryLabel: '#666666',
      separator: '#cccccc',
      error: '#c81e1e',
    },
  }),
}));

vi.mock('../../../theme/tokens', () => ({
  borderRadius: { md: 8 },
  spacing: { 2: 8, 3: 12, 4: 16 },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../../lib/okhsl', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/okhsl')>();
  return {
    ...actual,
    okhslToHex: (okhsl: Okhsl) => {
      okhslHarness.conversionCount += 1;
      return actual.okhslToHex(okhsl);
    },
  };
});

import { OkhslColorPicker } from '../OkhslColorPicker';

const LIGHTNESS_LABEL = 'mobile.settings.accessibility.sliders.lightness';
const SATURATION_LABEL = 'mobile.settings.accessibility.sliders.saturation';
const HUE_LABEL = 'mobile.settings.accessibility.sliders.hue';
const HEX_LABEL = 'mobile.settings.accessibility.hexLabel';
// These are intentional visual-contract assertions: lightness and saturation
// each sample 12 stops, while hue includes both endpoints with 13 stops.
const EXPECTED_GRADIENT_STOP_COUNTS = [12, 12, 13] as const;
const EXPECTED_INITIAL_GRADIENT_CONVERSIONS = EXPECTED_GRADIENT_STOP_COUNTS.reduce(
  (total, stopCount) => total + stopCount,
  0,
);
const NON_LIGHTNESS_GRADIENT_CONVERSIONS = EXPECTED_GRADIENT_STOP_COUNTS[1] + EXPECTED_GRADIENT_STOP_COUNTS[2];

function responderEvent(pageX: number): ResponderEvent {
  return { nativeEvent: { pageX } };
}

function responder(label: string): ResponderConfig {
  const config = responderHarness.configsByLabel[label];
  if (!config) {
    throw new Error(`Missing PanResponder config for ${label}`);
  }
  return config;
}

function resolveNextMeasurement(width = 300, pageLeft = 0) {
  const callback = responderHarness.measurementCallbacks.shift();
  if (!callback) {
    throw new Error('Missing deferred measurement callback');
  }
  callback(0, 0, width, 14, pageLeft, 0);
}

function fireTrackLayouts() {
  for (const onLayout of responderHarness.trackLayoutCallbacks) {
    onLayout();
  }
}

function grant(label: string, pageX: number) {
  responder(label).onPanResponderGrant?.(responderEvent(pageX));
}

function move(label: string, moveX: number) {
  responder(label).onPanResponderMove?.(responderEvent(moveX), { moveX });
}

function release(label: string, pageX: number) {
  responder(label).onPanResponderRelease?.(responderEvent(pageX));
}

function terminate(label: string, pageX: number) {
  responder(label).onPanResponderTerminate?.(responderEvent(pageX));
}

function slider(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector(`[data-accessibility-label="${label}"]`);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Missing slider ${label}`);
  }
  return element;
}

function gradients(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-gradient]'));
}

function gradientColors(gradient: HTMLElement): string[] {
  return Array.from(gradient.querySelectorAll<HTMLElement>('[data-stop]'), (stop) => stop.dataset.color ?? '');
}

describe('OkhslColorPicker gradient updates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    responderHarness.configsByLabel = {};
    responderHarness.deferMeasurements = false;
    responderHarness.measurementCallbacks.length = 0;
    responderHarness.measurementCallCount = 0;
    responderHarness.mountGesture = null;
    responderHarness.trackLayoutCallbacks.clear();
    responderHarness.sliderRenderCounts = {};
    okhslHarness.conversionCount = 0;
  });

  afterEach(() => {
    cleanup();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('coalesces rapid drag moves into one gradient rebuild per 30 fps interval', () => {
    const onChange = vi.fn();
    render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    expect(okhslHarness.conversionCount).toBe(EXPECTED_INITIAL_GRADIENT_CONVERSIONS);
    expect(Object.keys(responderHarness.configsByLabel)).toHaveLength(3);

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      for (let moveIndex = 0; moveIndex < 20; moveIndex += 1) {
        move(LIGHTNESS_LABEL, 60 + moveIndex * 6);
      }
    });

    // Every move still publishes one precise colour, but none of the dependent
    // gradient stops rebuild before the bounded timer fires.
    expect(onChange).toHaveBeenCalledTimes(21);
    expect(okhslHarness.conversionCount).toBe(EXPECTED_INITIAL_GRADIENT_CONVERSIONS + 21);
    expect(responderHarness.sliderRenderCounts[SATURATION_LABEL]).toBe(1);
    expect(responderHarness.sliderRenderCounts[HUE_LABEL]).toBe(1);
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersToNextTimer();
    });
    expect(okhslHarness.conversionCount).toBe(
      EXPECTED_INITIAL_GRADIENT_CONVERSIONS + 21 + NON_LIGHTNESS_GRADIENT_CONVERSIONS,
    );
    expect(responderHarness.sliderRenderCounts[SATURATION_LABEL]).toBe(2);
    expect(responderHarness.sliderRenderCounts[HUE_LABEL]).toBe(2);

    // Keep moving after the first interval to prove each later interval also
    // coalesces its own burst instead of degrading into per-move rebuilds.
    act(() => {
      move(LIGHTNESS_LABEL, 210);
      move(LIGHTNESS_LABEL, 240);
    });
    expect(onChange).toHaveBeenCalledTimes(23);
    expect(okhslHarness.conversionCount).toBe(
      EXPECTED_INITIAL_GRADIENT_CONVERSIONS + 23 + NON_LIGHTNESS_GRADIENT_CONVERSIONS,
    );
    expect(responderHarness.sliderRenderCounts[SATURATION_LABEL]).toBe(2);
    expect(responderHarness.sliderRenderCounts[HUE_LABEL]).toBe(2);
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersToNextTimer();
    });
    expect(okhslHarness.conversionCount).toBe(
      EXPECTED_INITIAL_GRADIENT_CONVERSIONS + 23 + NON_LIGHTNESS_GRADIENT_CONVERSIONS * 2,
    );
    expect(responderHarness.sliderRenderCounts[SATURATION_LABEL]).toBe(3);
    expect(responderHarness.sliderRenderCounts[HUE_LABEL]).toBe(3);
    expect(Object.keys(responderHarness.configsByLabel)).toHaveLength(3);
  });

  it('flushes the exact final gradient on release and leaves no stale trailing update', () => {
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);
    const initialGradientColors = gradients(container).map(gradientColors);

    act(() => {
      grant(LIGHTNESS_LABEL, 60);
      move(LIGHTNESS_LABEL, 210);
      vi.advanceTimersByTime(10);
      move(LIGHTNESS_LABEL, 240);
      release(LIGHTNESS_LABEL, 270);
    });

    expect(slider(container, LIGHTNESS_LABEL).dataset.accessibilityValue).toBe('90%');
    const hexInput = container.querySelector<HTMLInputElement>(`[aria-label="${HEX_LABEL}"]`);
    expect(hexInput?.value).toBe(onChange.mock.lastCall?.[0]);
    expect(vi.getTimerCount()).toBe(0);

    const releasedGradients = gradients(container);
    expect(releasedGradients.map((gradient) => gradient.querySelectorAll('[data-stop]').length)).toEqual([
      ...EXPECTED_GRADIENT_STOP_COUNTS,
    ]);
    for (const gradient of releasedGradients) {
      const stops = gradient.querySelectorAll<HTMLElement>('[data-stop]');
      expect(stops[0]?.dataset.offset).toBe('0');
      expect(stops[stops.length - 1]?.dataset.offset).toBe('1');
      expect(Array.from(stops).every((stop) => /^#[0-9a-f]{6}$/i.test(stop.dataset.color ?? ''))).toBe(true);
    }

    const releasedGradientColors = releasedGradients.map(gradientColors);
    expect(releasedGradientColors[0]).toEqual(initialGradientColors[0]);
    expect(releasedGradientColors[1]).not.toEqual(initialGradientColors[1]);
    expect(releasedGradientColors[2]).not.toEqual(initialGradientColors[2]);
    const conversionsAfterRelease = okhslHarness.conversionCount;

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(okhslHarness.conversionCount).toBe(conversionsAfterRelease);
    expect(gradients(container).map(gradientColors)).toEqual(releasedGradientColors);
  });

  it('flushes termination and applies non-drag accessibility updates immediately', () => {
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    act(() => {
      grant(HUE_LABEL, 30);
      move(HUE_LABEL, 150);
      vi.advanceTimersByTime(10);
      terminate(HUE_LABEL, 225);
    });

    expect(slider(container, HUE_LABEL).dataset.accessibilityValue).toBe('270°');
    expect(vi.getTimerCount()).toBe(0);
    const conversionsAfterTerminate = okhslHarness.conversionCount;

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(okhslHarness.conversionCount).toBe(conversionsAfterTerminate);

    fireEvent.doubleClick(slider(container, SATURATION_LABEL));
    expect(vi.getTimerCount()).toBe(0);
    expect(okhslHarness.conversionCount).toBeGreaterThan(conversionsAfterTerminate);
    expect(onChange).toHaveBeenCalled();
  });

  it('publishes the exact hue on a normal grant, move, and release', () => {
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    act(() => {
      grant(HUE_LABEL, 30);
      move(HUE_LABEL, 150);
      release(HUE_LABEL, 225);
    });

    expect(slider(container, HUE_LABEL).dataset.accessibilityValue).toBe('270°');
    const hexInput = container.querySelector<HTMLInputElement>(`[aria-label="${HEX_LABEL}"]`);
    expect(hexInput?.value).toBe(onChange.mock.lastCall?.[0]);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the mount-time colour as the source of truth if value changes during a drag', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    act(() => {
      grant(HUE_LABEL, 30);
    });
    const hexInput = container.querySelector<HTMLInputElement>(`[aria-label="${HEX_LABEL}"]`);
    const hexAfterGrant = hexInput?.value;

    rerender(<OkhslColorPicker value="#ff0000" onChange={onChange} />);
    expect(hexInput?.value).toBe(hexAfterGrant);

    act(() => {
      move(HUE_LABEL, 150);
      release(HUE_LABEL, 225);
    });

    expect(hexInput?.value).toBe(onChange.mock.lastCall?.[0]);
    expect(hexInput?.value).not.toBe('#ff0000');
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a pending gradient update when the picker unmounts', () => {
    const { unmount } = render(<OkhslColorPicker value="#00ff00" onChange={vi.fn()} />);

    act(() => {
      grant(SATURATION_LABEL, 30);
      move(SATURATION_LABEL, 210);
    });
    expect(vi.getTimerCount()).toBe(1);
    const conversionsBeforeUnmount = okhslHarness.conversionCount;

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(okhslHarness.conversionCount).toBe(conversionsBeforeUnmount);
  });

  it('coalesces grant, moves, and release behind one deferred measurement', () => {
    responderHarness.deferMeasurements = true;
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);
    const conversionsBeforeDrag = okhslHarness.conversionCount;

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      move(LIGHTNESS_LABEL, 120);
      move(LIGHTNESS_LABEL, 180);
      release(LIGHTNESS_LABEL, 270);
    });

    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(okhslHarness.conversionCount).toBe(conversionsBeforeDrag);
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      resolveNextMeasurement();
    });

    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(0);
    expect(slider(container, LIGHTNESS_LABEL).dataset.accessibilityValue).toBe('90%');
    expect(onChange).toHaveBeenCalledTimes(1);
    const hexInput = container.querySelector<HTMLInputElement>(`[aria-label="${HEX_LABEL}"]`);
    expect(hexInput?.value).toBe(onChange.mock.lastCall?.[0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('finishes a deferred release without applying a coordinate when the track measures zero width', () => {
    responderHarness.deferMeasurements = true;
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      move(LIGHTNESS_LABEL, 180);
      release(LIGHTNESS_LABEL, 270);
    });

    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);

    act(() => {
      resolveNextMeasurement(0);
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      fireTrackLayouts();
    });

    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(0);

    // The zero-width release still ends the picker-wide drag, so a later
    // accessibility update applies its gradient immediately instead of being
    // left behind the drag throttle.
    fireEvent.doubleClick(slider(container, SATURATION_LABEL));
    expect(onChange).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('installs measurement before a queued mount-time gesture reaches passive effects', () => {
    responderHarness.mountGesture = {
      label: LIGHTNESS_LABEL,
      grantPageX: 30,
      releasePageX: 270,
    };
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    expect(responderHarness.mountGesture).toBeNull();
    expect(responderHarness.measurementCallCount).toBe(1);
    expect(slider(container, LIGHTNESS_LABEL).dataset.accessibilityValue).toBe('90%');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('re-measures the latest coordinate when track layout changes during a drag', () => {
    responderHarness.deferMeasurements = true;
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      move(LIGHTNESS_LABEL, 180);
      release(LIGHTNESS_LABEL, 270);
      fireTrackLayouts();
    });

    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      resolveNextMeasurement();
    });

    // The result measured against the stale layout is discarded and the
    // coalesced final coordinate is measured once more against the new layout.
    expect(onChange).not.toHaveBeenCalled();
    expect(responderHarness.measurementCallCount).toBe(2);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);

    act(() => {
      resolveNextMeasurement(300, 0);
    });

    expect(slider(container, LIGHTNESS_LABEL).dataset.accessibilityValue).toBe('90%');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a deferred measurement after unmount', () => {
    responderHarness.deferMeasurements = true;
    const onChange = vi.fn();
    const { unmount } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      move(LIGHTNESS_LABEL, 210);
    });
    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);
    const conversionsBeforeUnmount = okhslHarness.conversionCount;

    unmount();
    act(() => {
      resolveNextMeasurement();
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(okhslHarness.conversionCount).toBe(conversionsBeforeUnmount);
    expect(responderHarness.measurementCallCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores an old measurement when a newer drag starts before it resolves', () => {
    responderHarness.deferMeasurements = true;
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);
    const conversionsBeforeDrag = okhslHarness.conversionCount;

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      release(LIGHTNESS_LABEL, 90);
      grant(LIGHTNESS_LABEL, 150);
      release(LIGHTNESS_LABEL, 240);
    });
    expect(responderHarness.measurementCallCount).toBe(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);

    act(() => {
      resolveNextMeasurement();
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(okhslHarness.conversionCount).toBe(conversionsBeforeDrag);
    expect(responderHarness.measurementCallCount).toBe(2);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);

    act(() => {
      resolveNextMeasurement();
    });

    expect(slider(container, LIGHTNESS_LABEL).dataset.accessibilityValue).toBe('80%');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(responderHarness.measurementCallbacks).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a newer slider drag active when an old deferred release resolves', () => {
    responderHarness.deferMeasurements = true;
    const onChange = vi.fn();
    const { container } = render(<OkhslColorPicker value="#00ff00" onChange={onChange} />);
    const conversionsBeforeDrag = okhslHarness.conversionCount;

    act(() => {
      grant(LIGHTNESS_LABEL, 30);
      release(LIGHTNESS_LABEL, 90);
      grant(SATURATION_LABEL, 60);
      // A late termination from the old responder must be as inert as its
      // deferred release once another channel owns the picker-wide gesture.
      terminate(LIGHTNESS_LABEL, 120);
    });

    expect(responderHarness.measurementCallCount).toBe(2);
    expect(responderHarness.measurementCallbacks).toHaveLength(2);
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      resolveNextMeasurement();
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(okhslHarness.conversionCount).toBe(conversionsBeforeDrag);
    expect(responderHarness.measurementCallbacks).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      resolveNextMeasurement();
    });

    expect(slider(container, SATURATION_LABEL).dataset.accessibilityValue).toBe('20%');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(okhslHarness.conversionCount).toBe(conversionsBeforeDrag + 1);
    // The saturation update remains inside the active drag's ~30 fps
    // throttle. A stale lightness release would flush it immediately.
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      terminate(SATURATION_LABEL, 90);
    });

    expect(slider(container, SATURATION_LABEL).dataset.accessibilityValue).toBe('30%');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('OkhslColorPicker invalid hex', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the invalid-hex message in the theme error colour', () => {
    const { container, getByText } = render(createElement(OkhslColorPicker, { value: '#336699', onChange: vi.fn() }));
    const hexInput = container.querySelector<HTMLInputElement>(`[aria-label="${HEX_LABEL}"]`);
    if (!hexInput) {
      throw new Error('Missing hex input');
    }

    fireEvent.change(hexInput, { target: { value: '#zz' } });

    expect(getByText('mobile.settings.accessibility.invalidHex').getAttribute('data-color')).toBe('#c81e1e');
  });
});
