// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { LogbookEntry } from '@boardsesh/board-react';
import { makeEntry, SENT } from '../logbook/__tests__/helpers/entries';

vi.mock('react-native', async () => (await import('../climbers/__tests__/helpers/native-stubs')).reactNative);
vi.mock('react-i18next', () => import('../climbers/__tests__/helpers/english'));
vi.mock('../../Text', async () => (await import('../climbers/__tests__/helpers/native-stubs')).text);
vi.mock('../../Icon', async () => (await import('../climbers/__tests__/helpers/native-stubs')).icon);
vi.mock('../../PressableSurface', async () => (await import('../climbers/__tests__/helpers/native-stubs')).pressable);
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: 'liquidGlass', brandColors: {}, systemColors: {} }),
}));
vi.mock(
  '../../../hooks/use-grade-format',
  async () => (await import('../climbers/__tests__/helpers/native-stubs')).gradeFormat,
);
vi.mock('../../../lib/offline-nudges/use-viewport-exposure', () => ({
  useViewportExposure: () => ({ viewRef: null, onLayout: () => {} }),
}));
vi.mock('../../../lib/intl-formatter-cache', () => ({
  getCachedDateTimeFormat: () => ({ format: () => '7:42pm' }),
}));

import { LogbookEntryRow, type LogbookEntryRowProps } from '../LogbookEntryRow';

const noop = () => {};
const renderRow = (overrides: Partial<LogbookEntry>, props: Partial<LogbookEntryRowProps> = {}) =>
  render(
    <LogbookEntryRow
      entry={makeEntry(overrides)}
      showMirrorTag={false}
      dayNumberLabel="Day 14"
      dayLabel="Yesterday"
      leadsDay
      asksForNote={false}
      onWriteNote={noop}
      onNotePromptSeen={noop}
      {...props}
    />,
  );
const rowLabel = (container: HTMLElement) =>
  container.querySelector('[aria-label^="Day 14"], [aria-label^="Yesterday"]')?.getAttribute('aria-label');

afterEach(cleanup);

describe('LogbookEntryRow result', () => {
  it.each([
    ['Sent in 3 at 40°', { ...SENT, tries: 3 }],
    ['Flash at 40°', { status: 'flash', is_ascent: true }],
    // The headline over the list already says whether the climb went.
    ['4 tries at 45°', { tries: 4, angle: 45 }],
    // Imported with no try count.
    ['1 try at 40°', { tries: 0 }],
    ['Sent in 2 at 40°', { status: undefined, is_ascent: true, tries: 2 }],
  ] satisfies Array<[string, Partial<LogbookEntry>]>)('reads "%s"', (result, overrides) => {
    expect(renderRow(overrides).getByText(result)).toBeTruthy();
  });

  // The words are the status: no disc, tick or bolt stands in for them.
  it.each([SENT, { status: 'flash', is_ascent: true }, {}] satisfies Array<Partial<LogbookEntry>>)(
    'draws no status glyph for %o',
    (overrides) => {
      expect(renderRow(overrides).container.querySelector('[data-icon]')).toBeNull();
    },
  );
});

describe('LogbookEntryRow details', () => {
  it.each([
    ['V23 · 4★ · 7:42pm', { ...SENT, difficulty: 23, quality: 4 }],
    ['7:42pm', { ...SENT }],
    // The climber's own synced rating, when the tick has none.
    ['3★ · 7:42pm', { ...SENT, quality: null, effectiveQuality: 3 }],
    // A try that did not go carries no rating.
    ['V23 · 7:42pm', { difficulty: 23, quality: 4, effectiveQuality: 4 }],
  ] satisfies Array<[string, Partial<LogbookEntry>]>)('reads "%s"', (details, overrides) => {
    expect(renderRow(overrides).getByText(details)).toBeTruthy();
  });

  it.each([
    [true, 'Mirror · 7:42pm'],
    [false, 'Original · 7:42pm'],
  ])('labels direction in plain text (mirrored=%s)', (isMirror, details) => {
    expect(renderRow({ is_mirror: isMirror }, { showMirrorTag: true }).getByText(details)).toBeTruthy();
  });

  it('names no direction when mirroring is unsupported', () => {
    expect(renderRow({ is_mirror: true }).container.textContent).not.toMatch(/Mirror|Original/);
  });
});

describe('LogbookEntryRow day', () => {
  it('prints the date on the first log of a day only', () => {
    expect(renderRow({}).queryByText('Yesterday')).toBeTruthy();
    cleanup();
    expect(renderRow({}, { leadsDay: false }).queryByText('Yesterday')).toBeNull();
  });
});

describe('LogbookEntryRow accessibility label', () => {
  it('reads the whole log in one go', () => {
    const { container } = renderRow(
      { ...SENT, tries: 3, difficulty: 23, quality: 4, is_mirror: true, comment: 'Right foot high.' },
      { showMirrorTag: true },
    );
    expect(rowLabel(container)).toBe('Day 14, Yesterday, Sent in 3 at 40°, V23, 4 stars, Mirror, 7:42pm');
    // The note is its own element, because it can be tapped.
    expect(container.querySelector('[aria-label="Right foot high."]')).toBeTruthy();
  });

  it('leaves out what the log does not have, and a day number already said', () => {
    expect(rowLabel(renderRow({ tries: 5 }, { leadsDay: false }).container)).toBe('Yesterday, 5 tries at 40°, 7:42pm');
  });
});

it('hands the picture of its videos what the log is: the result and the day, as on the note button', () => {
  const { getByText } = renderRow(
    { ...SENT, tries: 3 },
    { leadsDay: false, renderVideos: ({ uuid }, about) => <i>{`${uuid}: ${about}`}</i> },
  );
  expect(getByText('tick-1: Sent in 3 at 40°, Yesterday')).toBeTruthy();
});
