import { describe, expect, it } from 'vitest';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';
import { storyUpcomingComp, STORY_SERVER_NOW_MS } from '../../../dev/fixtures/comp-live';
import { STORY_GYM_COMPS } from '../../../dev/fixtures/comps';
import {
  calendarDayKey,
  compLeadUpDismissKey,
  gymCompLeadUp,
  resolveCompLeadUp,
  type CompLeadUpStage,
} from '../comp-lead-up';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Saturday 16 January 2027, 19:05 UTC. */
const NOW = STORY_SERVER_NOW_MS;

function stageAt(startsAt: string | null, nowMs = NOW, timeZone = 'UTC'): CompLeadUpStage | null {
  return resolveCompLeadUp(storyUpcomingComp(startsAt as string), nowMs, timeZone)?.stage ?? null;
}

function iso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

describe('resolveCompLeadUp', () => {
  it('shows nothing without a comp, a start time, or a comp that still runs', () => {
    expect(resolveCompLeadUp(null, NOW, 'UTC')).toBeNull();
    expect(stageAt(null)).toBeNull();
    expect(stageAt('not a date')).toBeNull();
    for (const status of ['cancelled', 'finished', 'draft'] as const) {
      expect(resolveCompLeadUp(storyUpcomingComp(iso(NOW + DAY), status), NOW, 'UTC')).toBeNull();
    }
  });

  it('is live once a category starts, with or without a start time', () => {
    expect(resolveCompLeadUp(storyUpcomingComp(iso(NOW + 3 * DAY), 'live'), NOW, 'UTC')?.stage).toBe('live');
    expect(resolveCompLeadUp({ ...storyUpcomingComp('', 'live'), startsAt: null }, NOW, 'UTC')).toMatchObject({
      stage: 'live',
      startsAt: null,
    });
  });

  it.each([
    ['8 days out', NOW + 8 * DAY, null],
    ['7 days and a minute out', NOW + 7 * DAY + 60_000, null],
    ['exactly 7 days out, the same weekday', NOW + 7 * DAY, null],
    ['6 days and 23 hours out, the same weekday', NOW + 7 * DAY - HOUR, null],
    ['6 days out', NOW + 6 * DAY, 'week'],
    ['2 days out', NOW + 2 * DAY, 'week'],
    ['tomorrow at 1 am', Date.parse('2027-01-17T01:00:00.000Z'), 'week'],
    ['later today', Date.parse('2027-01-16T23:30:00.000Z'), 'today'],
    ['right now', NOW, 'today'],
    ['2 hours late and still scheduled', NOW - 2 * HOUR, 'today'],
    ['12 hours late', NOW - 12 * HOUR, 'today'],
    ['13 hours late', NOW - 13 * HOUR, null],
  ] as const)('a scheduled comp %s reads %s', (_label, startMs, expected) => {
    expect(stageAt(iso(startMs))).toBe(expected);
  });

  it('hides a late start once midnight passed: it is no longer "today"', () => {
    const start = '2027-01-16T23:00:00.000Z';
    expect(stageAt(start, Date.parse('2027-01-16T23:50:00.000Z'))).toBe('today');
    expect(stageAt(start, Date.parse('2027-01-17T01:00:00.000Z'))).toBeNull();
  });

  it('reads "today" on the calendar day of the given time zone', () => {
    // 02:00 UTC on the 17th is the next day in UTC, the same day in Auckland (UTC+13).
    const start = '2027-01-17T02:00:00.000Z';
    expect(stageAt(start, NOW, 'UTC')).toBe('week');
    expect(stageAt(start, NOW, 'Pacific/Auckland')).toBe('today');
  });

  it('follows the clock it is handed, so a server clock moves the stage', () => {
    const start = iso(NOW + 3 * HOUR);
    const phoneClockADayBehind = NOW - DAY;
    expect(stageAt(start, phoneClockADayBehind)).toBe('week');
    expect(stageAt(start, NOW)).toBe('today');
  });

  it('carries what the capsule needs', () => {
    expect(resolveCompLeadUp(storyUpcomingComp('2027-01-18T18:00:00.000Z'), NOW, 'UTC')).toEqual({
      compUuid: 'story-comp-winter-ladder',
      gymUuid: 'story-gym-klimmuur',
      boardUuid: expect.any(String),
      name: 'Winter ladder',
      startsAt: '2027-01-18T18:00:00.000Z',
      stage: 'week',
    });
  });
});

describe('calendarDayKey', () => {
  it('names the day in the time zone', () => {
    expect(calendarDayKey(NOW, 'UTC')).toBe('2027-01-16');
    expect(calendarDayKey(NOW, 'Pacific/Auckland')).toBe('2027-01-17');
  });
});

describe('compLeadUpDismissKey', () => {
  it('scopes a Hide to one comp and one stage', () => {
    const keys = (['week', 'today', 'live'] as const).map((stage) => compLeadUpDismissKey({ compUuid: 'c', stage }));
    expect(new Set(keys).size).toBe(3);
    expect(compLeadUpDismissKey({ compUuid: 'c', stage: 'week' })).not.toBe(
      compLeadUpDismissKey({ compUuid: 'd', stage: 'week' }),
    );
  });
});

describe('gymCompLeadUp', () => {
  const context = { gymUuid: 'story-gym-klimmuur', canCreate: false, nowMs: NOW, timeZone: 'UTC' };

  it('gives staff their setup rows instead', () => {
    expect(gymCompLeadUp(STORY_GYM_COMPS, { ...context, canCreate: true })).toBeNull();
  });

  it('picks the first comp the climber does not staff that is live or near', () => {
    expect(gymCompLeadUp(STORY_GYM_COMPS, context)?.comp.uuid).toBe('story-comp-live');
    expect(gymCompLeadUp(STORY_GYM_COMPS, context)?.leadUp.stage).toBe('live');
  });

  it('skips comps the climber has a role on', () => {
    const asJudge: CompSummary[] = STORY_GYM_COMPS.map((comp) => ({ ...comp, viewerRole: 'judge' }));
    expect(gymCompLeadUp(asJudge, context)).toBeNull();
  });

  it('shows a scheduled comp from 7 days out and not before', () => {
    const scheduled: CompSummary[] = [
      { ...STORY_GYM_COMPS[1], viewerRole: null, startsAt: iso(NOW + 8 * DAY) },
      { ...STORY_GYM_COMPS[1], uuid: 'soon', viewerRole: null, startsAt: iso(NOW + 2 * DAY) },
    ];
    expect(gymCompLeadUp(scheduled, context)).toMatchObject({ comp: { uuid: 'soon' }, leadUp: { stage: 'week' } });
    expect(gymCompLeadUp(scheduled.slice(0, 1), context)).toBeNull();
  });
});
