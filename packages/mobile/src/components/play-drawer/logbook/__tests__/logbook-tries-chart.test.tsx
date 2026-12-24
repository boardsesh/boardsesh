// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { LogbookEntry } from '@boardsesh/board-react';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import { screenSize } from '../../climbers/__tests__/helpers/native-stubs';
import { logStatus, noteText } from '../logbook-note';
import { makeEntry, onDay, SENT } from './helpers/entries';

vi.mock('react-native', async () => (await import('../../climbers/__tests__/helpers/native-stubs')).reactNative);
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
const label = () => screen.getByTestId('logbook-tries-chart').getAttribute('aria-label');

beforeEach(() => {
  screenSize.fontScale = 1;
});
afterEach(cleanup);

describe('triesChartLayout', () => {
  it.each([
    ['an iPhone', 393, 1, 14],
    ['a small iPhone', 320, 1, 11],
    ['an iPad, where more would only spread out', 1024, 1, 14],
    ['large text', 393, 2, 7],
    ['the largest text on a small phone', 320, 3.5, 5],
  ])('fits the days of %s', (_label, width, textScale, maxDays) => {
    expect(triesChartLayout(width, textScale).maxDays).toBe(maxDays);
  });

  it('gives a day the room its angle needs, and stops the dots growing first', () => {
    expect(triesChartLayout(393, 2)).toMatchObject({ pitch: 50, markScale: 1.5 });
    expect(triesChartLayout(393, 0.8)).toMatchObject({ pitch: 25, markScale: 1 });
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
    expect(label()).toBe('Tries per day, 1 day with a note');
  });

  it('keeps the newest days and says so when they do not all fit', () => {
    show(Array.from({ length: 20 }, (_, index) => onDay(index + 1, index === 0 ? { comment: 'Long ago.' } : {})));
    expect(screen.getByText('Last 14 of 20 days')).toBeTruthy();
    expect(screen.queryByText('Day with a note')).toBeNull();
    expect(label()).toBe('Tries per day, Last 14 of 20 days');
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
