import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { deriveClimbLedger } from '../climb-ledger';
import { deriveClimbTimeline, foldTimeline } from '../climb-timeline';
import { buildTimelineChart } from '../climb-timeline-chart';
import type { LogbookEntry } from '../types';

dayjs.extend(utc);

type Log = LogbookEntry & { note?: string };

// Built from local wall-clock times, so the days hold in whatever zone the suite runs in.
const at = (localWallClock: string, overrides: Partial<Log> = {}): Log => ({
  climbed_at: dayjs(localWallClock).utc().format('YYYY-MM-DDTHH:mm:ss'),
  difficulty: null,
  tries: 1,
  angle: 40,
  status: 'attempt',
  ...overrides,
});

const timelineOf = (logs: Log[], currentAngle = 40) =>
  deriveClimbTimeline(deriveClimbLedger(logs, { currentAngle }), { hasNote: (log) => Boolean(log.note) });

const NONE: ReadonlySet<string> = new Set();
const june = (day: number, overrides: Partial<Log> = {}) =>
  at(`2026-06-${String(day).padStart(2, '0')} 18:00`, overrides);

describe('deriveClimbTimeline', () => {
  it('is empty for a climb with no logs', () => {
    expect(timelineOf([])).toEqual({ days: [], totalTries: 0, sendCount: 0, firstSend: null, span: null });
  });

  it('numbers days from the first over every angle, newest first, whatever the board is set to', () => {
    const logs = [june(5), june(1, { angle: 50 }), june(3, { angle: 45 })];
    for (const angle of [40, 45, 20]) {
      expect(timelineOf(logs, angle).days.map((day) => [day.dayNumber, day.angle])).toEqual([
        [3, 40],
        [2, 45],
        [1, 50],
      ]);
    }
  });

  it('counts one local day once, however late in it the climber was and at however many angles', () => {
    const { days, totalTries } = timelineOf([
      at('2026-06-01 00:10', { tries: 2 }),
      at('2026-06-01 23:50', { angle: 45, tries: 3 }),
      at('2026-06-02 00:10'),
    ]);
    expect(days.map((day) => [day.dayKey, day.totalTries])).toEqual([
      ['2026-06-02', 1],
      ['2026-06-01', 5],
    ]);
    expect(totalTries).toBe(6);
  });

  it('counts tries the way the ledger does: a flash is one, an imported zero is one', () => {
    const { totalTries } = timelineOf([june(1, { status: 'flash', tries: 4 }), june(2, { tries: 0 })]);
    expect(totalTries).toBe(2);
  });

  it("puts a day's logs newest first across angles, a send over tries from the same minute", () => {
    const send = june(1, { status: 'send', tries: 2 });
    const sameMinute = june(1, { tries: 3 });
    const later = at('2026-06-01 19:00', { angle: 50 });
    expect(timelineOf([send, sameMinute, later]).days[0].entries).toEqual([later, send, sameMinute]);
  });

  it.each([40, 50])('orders logs that share a time the same way with the board at %s: steeper first', (boardAngle) => {
    const flat = june(1, { tries: 2 });
    const steep = june(1, { angle: 50, tries: 2 });
    for (const logs of [
      [flat, steep],
      [steep, flat],
    ]) {
      const [day] = timelineOf(logs, boardAngle).days;
      expect(day.entries).toEqual([steep, flat]);
      expect(day.angle).toBe(50);
    }
  });

  it('keeps the ledger order of two tries at one angle that share a time', () => {
    const logs = [june(1, { tries: 2 }), june(1, { tries: 3 })];
    const [section] = deriveClimbLedger(logs, { currentAngle: 40 }).angles;
    expect(timelineOf(logs).days[0].entries).toEqual(section.days[0].entries);
  });

  it('gives a day at two angles to the one that was sent, else the one with the most tries', () => {
    const tried = timelineOf([june(1, { tries: 2 }), june(1, { angle: 50, tries: 5 })]);
    expect(tried.days[0].angle).toBe(50);
    const sent = timelineOf([june(1, { status: 'send', tries: 2 }), june(1, { angle: 50, tries: 5 })]);
    expect(sent.days[0].angle).toBe(40);
  });

  it('names the day of the first send and counts the repeats', () => {
    const timeline = timelineOf([june(1), june(2, { status: 'send', tries: 3 }), june(9, { status: 'send' })]);
    expect(timeline.firstSend).toEqual({ dayNumber: 2, dayKey: '2026-06-02', flash: false });
    expect(timeline.sendCount).toBe(2);
  });

  it('calls it a flash only when the flash was the first log of all', () => {
    expect(timelineOf([june(1, { status: 'flash' }), june(4, { status: 'send' })]).firstSend?.flash).toBe(true);
    const afterDays = timelineOf([june(1, { angle: 50 }), june(3, { angle: 30, status: 'flash' })]);
    expect(afterDays.firstSend).toMatchObject({ dayNumber: 2, flash: false });
    const afterTries = timelineOf([at('2026-06-01 10:00', { angle: 50 }), june(1, { angle: 30, status: 'flash' })]);
    expect(afterTries.firstSend?.flash).toBe(false);
  });

  it.each([
    ['2026-06-01', '2026-06-01', null],
    ['2026-06-01', '2026-06-07', null],
    ['2026-06-01', '2026-06-08', { unit: 'week', count: 1 }],
    ['2026-10-03', '2026-11-21', { unit: 'week', count: 7 }],
    ['2026-01-01', '2026-04-01', { unit: 'month', count: 3 }],
    ['2024-01-01', '2026-06-01', { unit: 'year', count: 2 }],
  ])('spans %s to %s as %o', (first, last, span) => {
    expect(timelineOf([at(`${first} 12:00`), at(`${last} 12:00`)]).span).toEqual(span);
  });
});

describe('foldTimeline', () => {
  const shape = (logs: Log[], opened = NONE) =>
    foldTimeline(timelineOf(logs), opened).map((row) =>
      row.kind === 'day' ? row.day.dayNumber : `${row.fromDay}-${row.toDay}:${row.totalTries}`,
    );
  const project = Array.from({ length: 10 }, (_, index) =>
    june(index + 1, {
      tries: 2,
      ...(index === 3 ? { note: 'Reachy' } : {}),
      ...(index === 6 ? { status: 'send' as const } : {}),
    }),
  );

  it('opens the newest day, the day with a note and the day of the first send', () => {
    expect(shape(project)).toEqual([10, '8-9:4', 7, '5-6:4', 4, '1-3:6']);
  });

  it('opens the days of a run that was tapped, and only those', () => {
    expect(shape(project, new Set(['2026-06-05', '2026-06-06']))).toEqual([10, '8-9:4', 7, 6, 5, 4, '1-3:6']);
  });

  it('keeps an opened day open when a note cleared from it was all that held it', () => {
    const cleared = project.map(({ note: _note, ...log }) => log);
    expect(shape(cleared)).toContain('1-6:12');
    expect(shape(cleared, new Set(['2026-06-04']))).toEqual([10, '8-9:4', 7, '5-6:4', 4, '1-3:6']);
  });

  it('does not open a repeat: only the first send leads the story', () => {
    const repeated = project.map((log, index) => (index === 8 ? { ...log, status: 'send' as const } : log));
    expect(shape(repeated)[1]).toBe('8-9:4');
  });

  it('folds nothing up to five days, and folds from six', () => {
    expect(shape(project.slice(0, 5))).toEqual([5, 4, 3, 2, 1]);
    expect(shape(project.slice(0, 6))).toEqual([6, '5-5:2', 4, '1-3:6']);
  });
});

describe('buildTimelineChart', () => {
  const chartOf = (logs: Log[], limits = { maxDays: 14, maxMarks: 5 }) => buildTimelineChart(timelineOf(logs), limits);

  it('waits for three days', () => {
    expect(chartOf([june(1), june(2)])).toBeNull();
    expect(chartOf([june(1), june(2), june(3)])).not.toBeNull();
  });

  it('needs room for three days too', () => {
    expect(chartOf([june(1), june(2), june(3)], { maxDays: 2, maxMarks: 5 })).toBeNull();
  });

  it('draws a dot per try, a tick for one of them on a sent day, and says when it left some out', () => {
    const chart = chartOf([
      june(1, { tries: 9 }),
      june(2, { tries: 3, note: 'Hi' }),
      june(3, { status: 'send', tries: 2 }),
    ]);
    expect(chart?.groups).toEqual([
      {
        angle: 40,
        columns: [
          { dayKey: '2026-06-01', dots: 5, sent: false, hasNote: false, capped: true },
          { dayKey: '2026-06-02', dots: 3, sent: false, hasNote: true, capped: false },
          { dayKey: '2026-06-03', dots: 1, sent: true, hasNote: false, capped: false },
        ],
      },
    ]);
    expect(chart?.notedDays).toBe(1);
  });

  it('brackets days in a row at one angle, and starts again when the climber comes back to it', () => {
    const chart = chartOf([june(1, { angle: 45 }), june(2, { angle: 45 }), june(3), june(4, { angle: 45 })]);
    expect(chart?.groups.map((group) => [group.angle, group.columns.length])).toEqual([
      [45, 2],
      [40, 1],
      [45, 1],
    ]);
  });

  it('keeps the newest days when they do not all fit', () => {
    const chart = chartOf(
      Array.from({ length: 20 }, (_, index) => june(index + 1)),
      { maxDays: 14, maxMarks: 5 },
    );
    expect(chart).toMatchObject({ shownDays: 14, totalDays: 20 });
    expect(chart?.groups[0].columns[0].dayKey).toBe('2026-06-07');
    expect(chart?.groups[0].columns.at(-1)?.dayKey).toBe('2026-06-20');
  });
});
