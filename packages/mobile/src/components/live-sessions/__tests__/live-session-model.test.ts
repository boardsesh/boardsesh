import { describe, expect, it } from 'vitest';
import type { LiveSession } from '@boardsesh/shared-schema';
import {
  countLiveNow,
  describeLiveNames,
  isQuietSession,
  elapsedParts,
  orderLiveCards,
  shortPersonName,
  toLiveCardModel,
  type LiveCardModel,
  type LiveCardPerson,
} from '../live-session-model';

function person(userId: string, displayName: string | null): LiveCardPerson {
  return { userId, displayName, avatarUrl: null };
}

function card(overrides: Partial<LiveCardModel> = {}): LiveCardModel {
  return {
    sessionId: 's1',
    startedAtMs: 0,
    host: person('host', 'Hana Host'),
    participants: [person('host', 'Hana Host')],
    participantCount: 1,
    followedParticipantIds: [],
    viewerIsMember: false,
    boardUuid: null,
    boardName: 'Kilter Original',
    boardType: 'kilter',
    gymName: 'Crux Collective',
    angle: 40,
    sendCount: 0,
    hardestSendGrade: null,
    currentClimbName: null,
    currentClimbGrade: null,
    reasons: ['FOLLOWING_USER'],
    ...overrides,
  };
}

describe('toLiveCardModel', () => {
  it('drops lastActivity and flattens board and climb fields', () => {
    const session: LiveSession = {
      sessionId: 's9',
      name: null,
      goal: null,
      color: null,
      startedAt: '2026-09-16T10:00:00.000Z',
      lastActivity: '2026-09-16T10:41:00.000Z',
      host: { userId: 'u1', displayName: 'Priya Nair', avatarUrl: null },
      participants: [{ userId: 'u1', displayName: 'Priya Nair', avatarUrl: null }],
      participantCount: 1,
      followedParticipantIds: ['u1'],
      viewerIsMember: false,
      isPublic: true,
      board: { uuid: 'b1', name: 'Kilter Original', slug: null, boardType: 'kilter', gymName: 'Crux' },
      boardType: 'kilter',
      angle: 40,
      sendCount: 7,
      flashCount: 2,
      hardestSendGrade: 'V6',
      currentClimb: { name: 'Legion', grade: 'V3' },
      reasons: ['FOLLOWING_USER'],
    };
    const model = toLiveCardModel(session);
    expect(model).not.toHaveProperty('lastActivity');
    expect(model.startedAtMs).toBe(Date.parse('2026-09-16T10:00:00.000Z'));
    expect(model.boardName).toBe('Kilter Original');
    expect(model.gymName).toBe('Crux');
    expect(model.currentClimbName).toBe('Legion');
    expect(model.currentClimbGrade).toBe('V3');
  });

  it('falls back to the session board type when the board is hidden', () => {
    const model = toLiveCardModel({
      sessionId: 's1',
      name: null,
      goal: null,
      color: null,
      startedAt: 'not a date',
      lastActivity: 'x',
      host: null,
      participants: [],
      participantCount: 0,
      followedParticipantIds: [],
      viewerIsMember: false,
      isPublic: true,
      board: null,
      boardType: 'tension',
      angle: null,
      sendCount: 0,
      flashCount: 0,
      hardestSendGrade: null,
      currentClimb: null,
      reasons: [],
    });
    expect(model.boardName).toBeNull();
    expect(model.boardType).toBe('tension');
    expect(model.startedAtMs).toBe(0);
  });
});

describe('orderLiveCards', () => {
  it('keeps known ids in place and appends new ones in backend order', () => {
    const first = orderLiveCards([], [card({ sessionId: 'a' }), card({ sessionId: 'b' })]);
    expect(first.map((entry) => entry.sessionId)).toEqual(['a', 'b']);

    // The backend re-sorted and a new session arrived: a and b must not swap.
    const second = orderLiveCards(
      first.map((entry) => entry.sessionId),
      [card({ sessionId: 'c' }), card({ sessionId: 'b' }), card({ sessionId: 'a' })],
    );
    expect(second.map((entry) => entry.sessionId)).toEqual(['a', 'b', 'c']);
  });

  it('drops ended sessions', () => {
    const ordered = orderLiveCards(['a', 'b', 'c'], [card({ sessionId: 'c' }), card({ sessionId: 'a' })]);
    expect(ordered.map((entry) => entry.sessionId)).toEqual(['a', 'c']);
  });

  it("always leads with the viewer's own session", () => {
    const ordered = orderLiveCards(
      ['a', 'b'],
      [card({ sessionId: 'a' }), card({ sessionId: 'b' }), card({ sessionId: 'mine', viewerIsMember: true })],
    );
    expect(ordered.map((entry) => entry.sessionId)).toEqual(['mine', 'a', 'b']);
  });
});

describe('shortPersonName', () => {
  it('abbreviates the last name', () => {
    expect(shortPersonName('Priya Nair')).toBe('Priya N.');
    expect(shortPersonName('  tom  van rijn ')).toBe('tom R.');
  });

  it('keeps handles and single names whole, and drops blanks', () => {
    expect(shortPersonName('crimpqueen')).toBe('crimpqueen');
    expect(shortPersonName('   ')).toBeNull();
    expect(shortPersonName(null)).toBeNull();
  });
});

describe('describeLiveNames', () => {
  it('names one climber', () => {
    expect(describeLiveNames(card(), 'viewer')).toEqual({ kind: 'one', name: 'Hana H.', others: 0 });
  });

  it('names two climbers when exactly two are on the roster', () => {
    const descriptor = describeLiveNames(
      card({ participants: [person('a', 'Priya Nair'), person('b', 'Tom Reed')], participantCount: 2 }),
      'viewer',
    );
    expect(descriptor).toEqual({ kind: 'two', first: 'Priya N.', second: 'Tom R.' });
  });

  it('puts followed climbers first and counts the rest against participantCount', () => {
    const descriptor = describeLiveNames(
      card({
        participants: [person('a', 'Ana Alvarez'), person('b', 'Priya Nair')],
        participantCount: 4,
        followedParticipantIds: ['b'],
      }),
      'viewer',
    );
    expect(descriptor).toEqual({ kind: 'one', name: 'Priya N.', others: 3 });
  });

  it('falls back to the host when nobody on the roster has a name', () => {
    const descriptor = describeLiveNames(card({ participants: [], participantCount: 2 }), 'viewer');
    expect(descriptor).toEqual({ kind: 'one', name: 'Hana H.', others: 1 });
  });

  it('says "Just you so far" for the viewer alone', () => {
    expect(
      describeLiveNames(
        card({ viewerIsMember: true, participants: [person('viewer', 'Me Myself')], participantCount: 1 }),
        'viewer',
      ),
    ).toEqual({ kind: 'justYou' });
  });

  it('names the one other climber in the viewer session', () => {
    expect(
      describeLiveNames(
        card({
          viewerIsMember: true,
          participants: [person('viewer', 'Me Myself'), person('a', 'Priya Nair')],
          participantCount: 2,
        }),
        'viewer',
      ),
    ).toEqual({ kind: 'youAnd', name: 'Priya N.' });
  });

  it('counts the others in a bigger viewer session', () => {
    expect(
      describeLiveNames(
        card({
          viewerIsMember: true,
          participants: [person('viewer', 'Me'), person('a', 'Priya Nair'), person('b', 'Tom Reed')],
          participantCount: 3,
        }),
        'viewer',
      ),
    ).toEqual({ kind: 'you', others: 2 });
  });
});

describe('describeLiveNames with a roster shorter than participantCount', () => {
  // Anonymous connections count toward participantCount but never appear in
  // participants, so the text must count against the total, not the roster.
  it('counts the unnamed others in the viewer session', () => {
    expect(
      describeLiveNames(
        card({ viewerIsMember: true, participants: [person('viewer', 'Me Myself')], participantCount: 3 }),
        'viewer',
      ),
    ).toEqual({ kind: 'you', others: 2 });
    // One named other plus an anonymous one is "You +2", not "You and Priya N.".
    expect(
      describeLiveNames(
        card({
          viewerIsMember: true,
          participants: [person('viewer', 'Me Myself'), person('a', 'Priya Nair')],
          participantCount: 3,
        }),
        'viewer',
      ),
    ).toEqual({ kind: 'you', others: 2 });
  });

  it('counts the unnamed others on a stranger session', () => {
    expect(
      describeLiveNames(card({ participants: [person('a', 'Priya Nair')], participantCount: 4 }), 'viewer'),
    ).toEqual({ kind: 'one', name: 'Priya N.', others: 3 });
    // Two named plus anonymous climbers is "Priya N. +3", never "Priya N. and Tom R.".
    expect(
      describeLiveNames(
        card({ participants: [person('a', 'Priya Nair'), person('b', 'Tom Reed')], participantCount: 4 }),
        'viewer',
      ),
    ).toEqual({ kind: 'one', name: 'Priya N.', others: 3 });
  });
});

describe('quiet sessions', () => {
  it('treats a session nobody is connected to as quiet, and leaves it out of the live count', () => {
    expect(isQuietSession(card({ participantCount: 0 }))).toBe(true);
    expect(isQuietSession(card({ participantCount: 1 }))).toBe(false);
    expect(
      countLiveNow([card({ participantCount: 0 }), card({ participantCount: 2 }), card({ participantCount: 1 })]),
    ).toBe(2);
  });
});

describe('elapsedParts', () => {
  it('splits minutes into hours and minutes, floored', () => {
    expect(elapsedParts(0, 12 * 60_000 + 59_000)).toEqual({ hours: 0, minutes: 12 });
    expect(elapsedParts(0, 65 * 60_000)).toEqual({ hours: 1, minutes: 5 });
  });

  it('never goes negative on a clock skewed ahead of now', () => {
    expect(elapsedParts(10 * 60_000, 0)).toEqual({ hours: 0, minutes: 0 });
  });
});
