import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { useTranslation } from '../../climbers/__tests__/helpers/english';
import { formatProjectHeadline, formatProjectSummary, formatResultAtAngle } from '../project-lines';

const t = useTranslation('session').t as unknown as TFunction<'session'>;
type Story = Parameters<typeof formatProjectHeadline>[0];

function story(overrides: Partial<Story> & { dayCount?: number } = {}): Story {
  const { dayCount = 14, ...rest } = overrides;
  return {
    days: Array.from({ length: dayCount }),
    firstSend: null,
    totalTries: 41,
    sendCount: 0,
    span: { unit: 'week', count: 7 },
    ...rest,
  };
}
const sent = { dayNumber: 14, dayKey: '2026-06-14', flash: false };

describe('formatProjectHeadline', () => {
  it.each([
    ['Sent on day 14', story({ firstSend: sent })],
    ['Flashed', story({ firstSend: { ...sent, dayNumber: 1, flash: true } })],
    ['14 days on it, not sent yet', story()],
    ['1 day on it, not sent yet', story({ dayCount: 1 })],
  ])('reads "%s"', (headline, project) => {
    expect(formatProjectHeadline(project, t)).toBe(headline);
  });
});

describe('formatProjectSummary', () => {
  it.each([
    ['41 tries over 7 weeks', story()],
    ['41 tries over 1 week', story({ span: { unit: 'week', count: 1 } })],
    ['41 tries over 4 months', story({ span: { unit: 'month', count: 4 } })],
    ['41 tries over 3 years', story({ span: { unit: 'year', count: 3 } })],
    ['41 tries', story({ span: null })],
    ['41 tries over 7 weeks', story({ firstSend: sent, sendCount: 1 })],
    ['41 tries over 7 weeks · 3 sends', story({ firstSend: sent, sendCount: 3 })],
    [null, story({ totalTries: 1, span: null })],
  ])('reads "%s"', (summary, project) => {
    expect(formatProjectSummary(project, t)).toBe(summary);
  });
});

describe('formatResultAtAngle', () => {
  it.each([
    ['Sent in 2 at 40°', { status: 'send', is_ascent: true, tries: 2, angle: 40 }],
    ['Flash at 25°', { status: 'flash', is_ascent: true, tries: 1, angle: 25 }],
    ['4 tries at 45°', { status: 'attempt', is_ascent: false, tries: 4, angle: 45 }],
    // Imported with no try count.
    ['1 try at 45°', { status: 'attempt', is_ascent: false, tries: 0, angle: 45 }],
  ] as const)('reads "%s"', (line, entry) => {
    expect(formatResultAtAngle(entry, t)).toBe(line);
  });
});
