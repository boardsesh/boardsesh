import { describe, expect, it } from 'vitest';
import { buildCompScreenModel, type CompCall } from '@boardsesh/kiosk';
import { buildCompScreenFixture } from '@boardsesh/kiosk/comp-fixtures';
import {
  divisionStartLine,
  shortGrade,
  wallCallDetail,
  wallClimbLine,
  wallNextCategoryLine,
} from '../wall-display-copy';
import { COMPS_LOCALES, compsT } from './comps-catalog-t';

// The wall display's words (#8971), read from the real catalogs.

const t = compsT('en-US');
const ENTRANT = { entrantUuid: 'e1', screenName: 'Sam K.', runningOrder: 3 };
const LIVES = { left: 2, total: 3 };
const BASE = { key: 'k', entrant: ENTRANT, expiresAt: 0 };

function fixtureCall(name: 'climb-live-call' | 'climb-live-final-four'): CompCall {
  const { snapshot, now } = buildCompScreenFixture(name);
  const model = buildCompScreenModel(snapshot, now);
  if (model === null || !('call' in model) || model.call === null) {
    throw new Error(`${name} has no call`);
  }
  return model.call;
}

describe('shortGrade', () => {
  it('leads with the V-grade and never cuts its number', () => {
    expect(shortGrade('6c/V5')).toBe('V5');
    expect(shortGrade('7a+/V7')).toBe('V7');
    expect(shortGrade('V10')).toBe('V10');
    expect(shortGrade('6c')).toBe('6c');
    expect(shortGrade(null)).toBeNull();
  });
});

describe('wallCallDetail', () => {
  it('says where each call leaves the climber', () => {
    expect(wallCallDetail({ ...BASE, kind: 'sent', lives: LIVES, nextClimbNumber: 6 }, t)).toBe('Through to climb 6');
    // Topping the last climb on the ladder leads nowhere.
    expect(wallCallDetail({ ...BASE, kind: 'sent', lives: LIVES, nextClimbNumber: null }, t)).toBeNull();
    expect(wallCallDetail({ ...BASE, kind: 'life_lost', lives: LIVES }, t)).toBe('2 of 3 lives left');
    expect(wallCallDetail({ ...BASE, kind: 'winner', divisionName: 'Women', gradeReached: '7b/V8' }, t)).toBe(
      'Women · Reached V8',
    );
    expect(wallCallDetail({ ...BASE, kind: 'winner', divisionName: null, gradeReached: null }, t)).toBeNull();
  });

  it('gives an OUT its place, shared or not, and the grade reached', () => {
    expect(wallCallDetail(fixtureCall('climb-live-call'), t)).toBe('=5th · reached V4');
    const out = { ...BASE, kind: 'out' as const, sharedPlace: false };
    expect(wallCallDetail({ ...out, place: 11, gradeReached: '6a/V3' }, t)).toBe('11th · reached V3');
    expect(wallCallDetail({ ...out, place: 2, gradeReached: null }, t)).toBe('2nd');
    expect(wallCallDetail({ ...out, place: null, gradeReached: '6a/V3' }, t)).toBe('Reached V3');
  });

  it('names the top grade when someone tops every climb', () => {
    expect(wallCallDetail(fixtureCall('climb-live-final-four'), t)).toBe('Reached V8');
  });

  it('reads in every shipped locale without falling back to a key', () => {
    for (const locale of COMPS_LOCALES) {
      const localeT = compsT(locale);
      const detail = wallCallDetail({ ...BASE, kind: 'sent', lives: LIVES, nextClimbNumber: 6 }, localeT);
      expect(detail).toContain('6');
      expect(detail).not.toContain('climber.');
      expect(localeT('climber.wall.rules', { count: 1 })).not.toContain('climber.');
    }
  });
});

describe('the rail lines', () => {
  it('says which division starts the ladder and which joins later', () => {
    expect(divisionStartLine({ divisionUuid: 'w', name: 'Women', startClimb: 1 }, 1, t)).toBe('Women start at climb 1');
    expect(divisionStartLine({ divisionUuid: 'o', name: 'Open', startClimb: 3 }, 1, t)).toBe('Open join at climb 3');
  });

  it('counts lives in the rules, one or many', () => {
    expect(t('climber.wall.rules', { count: 1 })).toBe('1 life · fail a climb, lose a life');
    expect(t('climber.wall.rules', { count: 3 })).toBe('3 lives · fail a climb, lose a life');
  });

  it('names the climb with its grade, or its number alone', () => {
    const climb = { rungUuid: 'r', position: 5, climbName: null, frames: '', mirrored: false };
    expect(wallClimbLine({ ...climb, gradeLabel: '6c/V5' }, t)).toBe('Climb 5 · 6c/V5');
    expect(wallClimbLine({ ...climb, gradeLabel: null }, t)).toBe('Climb 5');
  });

  it('names the next category and its time, or says the last one is done', () => {
    const next = { name: 'Open B', angle: 40, startAt: '2026-12-12T16:50:00.000Z' };
    expect(wallNextCategoryLine(next, t, 'en-US', 'UTC')).toBe('Next: Open B, 4:50 PM');
    expect(wallNextCategoryLine({ ...next, startAt: null }, t, 'en-US', 'UTC')).toBe('Next: Open B');
    expect(wallNextCategoryLine(null, t, 'en-US', 'UTC')).toBe('That was the last category.');
  });
});
