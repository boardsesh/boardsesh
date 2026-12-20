import { describe, expect, it } from 'vitest';
import type { SavedClimbSnapshot } from '../helpers';
import {
  createClimbCloseOutcome,
  deriveSaveSheet,
  draftAgeHours,
  editWindowHoursLeft,
  isAutoDraftName,
  isDraftForVisibility,
  nextAutoDraftNumber,
  shouldAutosaveToServer,
  visibilityOfSnapshot,
} from '../visibility';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-13T12:00:00.000Z');

function snapshot(overrides: Partial<SavedClimbSnapshot> = {}): SavedClimbSnapshot {
  return {
    uuid: 'climb-1',
    boardType: 'kilter',
    createdAt: new Date(NOW - 3 * HOUR).toISOString(),
    publishedAt: null,
    isDraft: true,
    ...overrides,
  };
}

const published = (hoursAgo: number) =>
  snapshot({ isDraft: false, publishedAt: new Date(NOW - hoursAgo * HOUR).toISOString() });

describe('visibility', () => {
  it('reads no row and a draft row as draft, a published row as published', () => {
    expect(visibilityOfSnapshot(null)).toBe('draft');
    expect(visibilityOfSnapshot(snapshot())).toBe('draft');
    expect(visibilityOfSnapshot(published(1))).toBe('published');
  });

  it('writes is_draft only for the draft state', () => {
    expect(isDraftForVisibility('draft')).toBe(true);
    expect(isDraftForVisibility('feedback')).toBe(false);
    expect(isDraftForVisibility('published')).toBe(false);
  });
});

describe('editWindowHoursLeft', () => {
  it('rounds the time left up to whole hours', () => {
    expect(editWindowHoursLeft(published(1), NOW)).toBe(23);
    expect(editWindowHoursLeft(published(23.9), NOW)).toBe(1);
  });

  it('is null for drafts, missing publish times and a closed window', () => {
    expect(editWindowHoursLeft(snapshot(), NOW)).toBeNull();
    expect(editWindowHoursLeft(snapshot({ isDraft: false, publishedAt: null }), NOW)).toBeNull();
    expect(editWindowHoursLeft(published(25), NOW)).toBeNull();
  });
});

describe('deriveSaveSheet', () => {
  it('offers Public, a disabled Ask for feedback and Draft on a new climb', () => {
    const sheet = deriveSaveSheet({ saved: null, sprayWall: false, now: NOW });
    expect(sheet.editHoursLeft).toBeNull();
    expect(sheet.rows).toEqual([
      { id: 'published', checked: false, disabled: false, soon: false, copy: 'default' },
      { id: 'feedback', checked: false, disabled: true, soon: true, copy: 'default' },
      { id: 'draft', checked: false, disabled: false, soon: false, copy: 'default' },
    ]);
  });

  it('says a spray wall draft is seen by the wall, not only the setter', () => {
    const sheet = deriveSaveSheet({ saved: snapshot(), sprayWall: true, now: NOW });
    expect(sheet.rows.find((row) => row.id === 'draft')?.copy).toBe('wall');
  });

  it('ticks Public and offers Hide it again inside the 24 hour window', () => {
    const sheet = deriveSaveSheet({ saved: published(1), sprayWall: false, now: NOW });
    expect(sheet.editHoursLeft).toBe(23);
    expect(sheet.rows[0]).toMatchObject({ id: 'published', checked: true });
    expect(sheet.rows[2]).toMatchObject({ id: 'draft', copy: 'hide' });
  });

  it('drops the Draft row once the window has closed', () => {
    const sheet = deriveSaveSheet({ saved: published(30), sprayWall: false, now: NOW });
    expect(sheet.rows.map((row) => row.id)).toEqual(['published', 'feedback']);
    expect(sheet.editHoursLeft).toBeNull();
  });

  it('enables Ask for feedback once it ships', () => {
    const sheet = deriveSaveSheet({ saved: null, sprayWall: false, now: NOW, feedbackAvailable: true });
    expect(sheet.rows[1]).toMatchObject({ id: 'feedback', disabled: false, soon: false });
  });
});

describe('createClimbCloseOutcome', () => {
  it('names each way a session can end', () => {
    expect(createClimbCloseOutcome({ holdCount: 0, saved: null })).toBe('empty');
    expect(createClimbCloseOutcome({ holdCount: 4, saved: null })).toBe('local_only');
    expect(createClimbCloseOutcome({ holdCount: 4, saved: snapshot({ delivery: 'queued' }) })).toBe('local_only');
    expect(createClimbCloseOutcome({ holdCount: 4, saved: snapshot() })).toBe('draft');
    expect(createClimbCloseOutcome({ holdCount: 4, saved: published(1) })).toBe('published');
  });
});

describe('draftAgeHours', () => {
  it('counts whole hours since creation', () => {
    expect(draftAgeHours(new Date(NOW - 3.5 * HOUR).toISOString(), NOW)).toBe(3);
    expect(draftAgeHours(null, NOW)).toBeNull();
    expect(draftAgeHours('not a date', NOW)).toBeNull();
  });
});

describe('shouldAutosaveToServer', () => {
  const ready = {
    authenticated: true,
    online: true,
    visibility: 'draft' as const,
    hasHolds: true,
    blocked: false,
    dirty: true,
    saveInFlight: false,
  };

  it('sends a changed draft with holds', () => {
    expect(shouldAutosaveToServer(ready)).toBe(true);
  });

  it.each([
    ['signed out', { authenticated: false }],
    ['offline', { online: false }],
    ['published', { visibility: 'published' as const }],
    ['no holds', { hasHolds: false }],
    ['blocked by lost holds', { blocked: true }],
    ['unchanged', { dirty: false }],
    ['a save on the wire', { saveInFlight: true }],
  ])('holds back when %s', (_label, change) => {
    expect(shouldAutosaveToServer({ ...ready, ...change })).toBe(false);
  });
});

describe('automatic draft names', () => {
  const english = (draftNumber: number) => `Draft ${draftNumber}`;
  const german = (draftNumber: number) => `Entwurf ${draftNumber}`;

  it('recognises the automatic name in the climber’s language', () => {
    expect(isAutoDraftName('Draft 3', english)).toBe(true);
    expect(isAutoDraftName('  Draft 12 ', english)).toBe(true);
    expect(isAutoDraftName('Entwurf 2', german)).toBe(true);
  });

  it('leaves real names alone', () => {
    expect(isAutoDraftName('Draft dodger', english)).toBe(false);
    expect(isAutoDraftName('My Draft 3 problem', english)).toBe(false);
    expect(isAutoDraftName('', english)).toBe(false);
  });

  it('numbers one past the climber’s drafts', () => {
    expect(nextAutoDraftNumber(2)).toBe(3);
    expect(nextAutoDraftNumber(null)).toBe(1);
  });
});
