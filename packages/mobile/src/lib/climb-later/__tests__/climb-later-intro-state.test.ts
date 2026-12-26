import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIMB_LATER_INTRO_ACCOUNTS_BEFORE } from '../climb-later-intro-rule';
import {
  giveUpClimbLaterIntroForLaunch,
  isClimbLaterIntroAhead,
  isClimbLaterIntroSettled,
  markClimbLaterIntroNotOwed,
  markClimbLaterIntroSeen,
  resetClimbLaterIntroStateForTests,
} from '../climb-later-intro-state';

const OLD_ACCOUNT = '2025-01-01T00:00:00.000Z';
let stored: Map<string, string>;
const phone = () => ({
  getString: (key: string) => stored.get(key),
  set: (key: string, answer: unknown) => void stored.set(key, answer as string),
});

beforeEach(() => {
  stored = new Map();
  resetClimbLaterIntroStateForTests(phone());
});

describe('what the phone remembers of the introduction', () => {
  it('knows who has seen it, account by account, after a restart', () => {
    expect(isClimbLaterIntroSettled('ana')).toBe(false);
    markClimbLaterIntroSeen('ana');
    resetClimbLaterIntroStateForTests(phone());
    expect(isClimbLaterIntroSettled('ana')).toBe(true);
    expect(isClimbLaterIntroSettled('ben')).toBe(false);
  });

  it('asks a "too new" account again once the date has moved, and never one that saw it', () => {
    markClimbLaterIntroNotOwed('ben');
    expect(isClimbLaterIntroSettled('ben')).toBe(true);
    stored.set('ben', '2026-01-01T00:00:00.000Z');
    expect(CLIMB_LATER_INTRO_ACCOUNTS_BEFORE).not.toBe('2026-01-01T00:00:00.000Z');
    expect(isClimbLaterIntroSettled('ben')).toBe(false);
  });

  it('shows nothing when the phone cannot say', () => {
    resetClimbLaterIntroStateForTests(null);
    expect(isClimbLaterIntroSettled('ana')).toBe(true);
    const getString = vi.fn(() => {
      throw new Error('locked');
    });
    resetClimbLaterIntroStateForTests({ ...phone(), getString });
    expect(isClimbLaterIntroSettled('ana')).toBe(true);
  });

  it('keeps it seen for this launch when the phone cannot store it', () => {
    const set = vi.fn(() => {
      throw new Error('full');
    });
    resetClimbLaterIntroStateForTests({ ...phone(), set });
    markClimbLaterIntroSeen('ana');
    expect(isClimbLaterIntroSettled('ana')).toBe(true);
  });

  it('forgets at the next launch that it gave up in this one', () => {
    giveUpClimbLaterIntroForLaunch('ana');
    expect(isClimbLaterIntroSettled('ana')).toBe(true);
    expect(isClimbLaterIntroAhead('ana', OLD_ACCOUNT)).toBe(false);
    expect(stored.size).toBe(0);
    resetClimbLaterIntroStateForTests(phone());
    expect(isClimbLaterIntroSettled('ana')).toBe(false);
  });

  it('is ahead of other prompts only for an account that is still owed it', () => {
    expect(isClimbLaterIntroAhead('ana', undefined)).toBe(false);
    expect(isClimbLaterIntroAhead('ana', CLIMB_LATER_INTRO_ACCOUNTS_BEFORE)).toBe(false);
    expect(isClimbLaterIntroAhead('ana', OLD_ACCOUNT)).toBe(true);
    markClimbLaterIntroSeen('ana');
    expect(isClimbLaterIntroAhead('ana', OLD_ACCOUNT)).toBe(false);
  });
});
