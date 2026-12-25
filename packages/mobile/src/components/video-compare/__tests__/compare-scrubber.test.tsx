// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({ phone: { os: 'android', said: [] as string[] } }));

type BoxProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityValue?: { text: string };
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
};
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: (words: string) => phone.said.push(words) },
  Platform: {
    get OS() {
      return phone.os;
    },
    select: (choices: { default?: unknown }) => choices.default,
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children, accessibilityLabel, accessibilityValue, onAccessibilityAction }: BoxProps) => (
    <div aria-label={accessibilityLabel} data-value={accessibilityValue?.text}>
      {children}
      {onAccessibilityAction ? (
        <>
          <button onClick={() => onAccessibilityAction({ nativeEvent: { actionName: 'increment' } })}>swipe up</button>
          <button onClick={() => onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } })}>
            swipe down
          </button>
        </>
      ) : null}
    </div>
  ),
}));
vi.mock('react-native-reanimated', async () => ({
  ...(await import('./fake-reanimated')).reanimated,
  default: { View: () => null },
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: Record<string, unknown> = {}) => [key, ...Object.values(values)].join(' '),
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../use-scrub', () => ({ useScrub: () => null }));

import { buildTimeline } from '@boardsesh/video-compare';
import { LineUpScrubber } from '../LineUpScrubber';

const course = { timeline: buildTimeline({ seconds: { a: 20, b: 20 }, moves: [] }), dots: [6, 12] };
function show(at: number) {
  const seekBoth = vi.fn<(to: number) => void>();
  const playhead = { value: at, get: () => at };
  const onHold = { a: () => {}, b: () => {}, both: () => {} };
  render(
    <LineUpScrubber
      lineUp={{ at: { a: at, b: at }, course, clashes: [], playhead: playhead as never, seekBoth, onHold }}
    />,
  );
  return { seekBoth, value: screen.getByLabelText('lineUp.bothVideos').dataset.value };
}

beforeEach(() => {
  Object.assign(phone, { os: 'ios', said: [] });
});
afterEach(cleanup);

describe('the scrubber that moves both videos, without looking', () => {
  it('stops on the next move and says which one it is', () => {
    const { seekBoth, value } = show(11.3);
    expect(value).toBeUndefined();
    fireEvent.click(screen.getByText('swipe up'));
    expect(seekBoth).toHaveBeenLastCalledWith(12);
    fireEvent.click(screen.getByText('swipe down'));
    expect(seekBoth.mock.lastCall?.[0]).toBeCloseTo(10.3);
    expect(phone.said).toEqual(['0:12, lineUp.onMove 2 2', '0:10, lineUp.afterMove 1']);
  });

  it('takes a move just past the step along, because that is where the videos go', () => {
    const { seekBoth } = show(10.9);
    fireEvent.click(screen.getByText('swipe up'));
    expect(seekBoth).toHaveBeenLastCalledWith(12);
  });

  it('leaves it to the value on Android', () => {
    phone.os = 'android';
    expect(show(6).value).toBe('0:06, lineUp.onMove 1 2');
    fireEvent.click(screen.getByText('swipe up'));
    expect(phone.said).toEqual([]);
  });
});
