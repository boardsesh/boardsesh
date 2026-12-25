// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { LogbookEntry } from '@boardsesh/board-react';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import { screenSize } from '../../climbers/__tests__/helpers/native-stubs';
import { logStatus, noteText } from '../logbook-note';
import { makeEntry, onDay, SENT } from './helpers/entries';

type LayoutEvent = { nativeEvent: { layout: { width: number } } };
const chartView = vi.hoisted(() => ({ onLayout: undefined as ((event: LayoutEvent) => void) | undefined }));
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../climbers/__tests__/helpers/native-stubs');
  return {
    ...reactNative,
    View: ({ onLayout, ...props }: { children?: ReactNode; onLayout?: (event: LayoutEvent) => void }) => {
      chartView.onLayout = onLayout ?? chartView.onLayout;
      return createElement(reactNative.View, props);
    },
  };
});
vi.mock('react-i18next', () => import('../../climbers/__tests__/helpers/english'));
vi.mock('../../../Text', async () => (await import('../../climbers/__tests__/helpers/native-stubs')).text);
vi.mock('../../../Icon', async () => (await import('../../climbers/__tests__/helpers/native-stubs')).icon);
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: { success: '#34D399' }, systemColors: {} }),
}));

import { LogbookTriesChart, triesChartLayout } from '../LogbookTriesChart';

function show(entries: LogbookEntry[]) {
  const ledger = deriveClimbLedger(entries, { currentAngle: 40, statusOf: logStatus });
  const timeline = deriveClimbTimeline(ledger, { statusOf: logStatus, hasNote: (entry) => noteText(entry) !== null });
  return render(<LogbookTriesChart timeline={timeline} />);
}
const layOutAt = (width: number) => act(() => chartView.onLayout?.({ nativeEvent: { layout: { width } } }));
const label = () => screen.getByTestId('logbook-tries-chart').getAttribute('aria-label');
const TWENTY_DAYS = Array.from({ length: 20 }, (_, index) => onDay(index + 1));

beforeEach(() => {
  screenSize.fontScale = 1;
});
afterEach(cleanup);

describe('triesChartLayout', () => {
  it.each([
    ['an iPhone', 361, 1, 14],
    ['a small iPhone', 288, 1, 11],
    ['an iPad sheet, where more would only spread out', 640, 1, 14],
    ['large text', 361, 2, 7],
  ])('fits the days of %s', (_label, room, textScale, maxDays) => {
    expect(triesChartLayout(room, textScale).maxDays).toBe(maxDays);
  });

  it('never draws wider than the room there is, at any text size', () => {
    for (const room of [240, 288, 343, 361, 640]) {
      for (const textScale of [0.8, 1, 1.35, 2, 2.76, 3.6]) {
        const { maxDays, pitch } = triesChartLayout(room, textScale);
        expect(maxDays * pitch).toBeLessThanOrEqual(room);
      }
    }
  });

  it('gives a day the room its angle needs, and stops the dots growing first', () => {
    expect(triesChartLayout(361, 2)).toMatchObject({ pitch: 50, markScale: 1.5 });
    expect(triesChartLayout(361, 0.8)).toMatchObject({ pitch: 25, markScale: 1 });
  });
});

describe('LogbookTriesChart', () => {
  it('waits for a third day', () => {
    show([onDay(1), onDay(2)]);
    expect(screen.queryByTestId('logbook-tries-chart')).toBeNull();
  });

  it('puts each angle once under its run of days, and marks the send', () => {
    const { container } = show([onDay(1, { angle: 45 }), onDay(2, { angle: 45 }), onDay(3, SENT)]);
    expect(container.textContent).toBe('45°40°');
    expect(container.querySelectorAll('[data-icon="check.small"]')).toHaveLength(1);
    expect(label()).toBe('Tries per day');
  });

  it('explains the bright dots only when a day shown has a note', () => {
    show([onDay(1, { comment: 'Heel first.' }), onDay(2), onDay(3)]);
    expect(screen.getByText('Day with a note')).toBeTruthy();
    expect(screen.queryByTestId('logbook-chart-ring')).toBeNull();
    expect(label()).toBe('Tries per day, 1 day with a note');
  });

  // It has no dot to brighten.
  it('rings the tick of a one-try send with a note, and shows that ring in the legend', () => {
    show([onDay(1), onDay(2, SENT), onDay(3, { ...SENT, comment: 'Felt easy.' })]);
    expect(screen.getAllByTestId('logbook-chart-ring')).toHaveLength(2);
    expect(screen.getByText('Day with a note').parentElement?.children).toHaveLength(2);
  });

  it('keeps the newest days and says so when they do not all fit', () => {
    show([onDay(1, { comment: 'Long ago.' }), ...TWENTY_DAYS.slice(1)]);
    expect(screen.getByText('Last 14 of 20 days')).toBeTruthy();
    expect(screen.queryByText('Day with a note')).toBeNull();
    expect(label()).toBe('Tries per day, Last 14 of 20 days');
  });

  // The window says 393pt; a sheet can be narrower than that says.
  it('goes by the width it was laid out at', () => {
    show(TWENTY_DAYS);
    layOutAt(200);
    expect(screen.getByText('Last 8 of 20 days')).toBeTruthy();
  });

  it('stands aside when not even three days fit, and comes back when they do', () => {
    show(TWENTY_DAYS);
    layOutAt(60);
    expect(screen.queryByTestId('logbook-tries-chart')).toBeNull();
    layOutAt(361);
    expect(screen.getByTestId('logbook-tries-chart')).toBeTruthy();
  });

  it('says when a day had more tries than it can draw', () => {
    const { container } = show([
      onDay(1, { tries: 12 }),
      onDay(2),
      makeEntry({ uuid: 'c', climbed_at: '2026-06-09T12:00:00' }),
    ]);
    expect(container.querySelectorAll('[data-icon="plus"]')).toHaveLength(1);
  });
});
