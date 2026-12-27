import { describe, expect, it } from 'vitest';
import { goesBefore, mayBeLogged, onePerClimb, savedPiles } from '../saved-piles';
import { fixture, project } from './fixtures';

const at = new Date(2026, 11, 21, 18).getTime();
const minute = 60_000;
const hour = 60 * minute;
const none = () => false;
const film = (id: string, minutes: number, patch = {}) => ({
  ...fixture({ recordedAt: at + minutes * minute, ...patch }),
  id,
  local: true,
  cloud: false,
});

describe('what one save filed', () => {
  it('asks once per climb and visit for the send nobody logged', () => {
    const [pile, ...others] = savedPiles(
      [film('sent', 9, { outcome: 'send' }), film('one', 0), film('two', 4), film('after', 12)],
      none,
    );
    expect(others).toEqual([]);
    expect(pile.clips.map(({ id }) => id)).toEqual(['one', 'two', 'sent', 'after']);
    expect(pile.unloggedAt).toBe(at + 9 * minute);
    // Only the climb: this object goes on to other screens, and one video's own details must not.
    expect(pile.project).toEqual(project);
  });

  it('asks nothing for attempts, for a send with a log, or once one of the videos is settled', () => {
    expect(savedPiles([film('one', 0)], none)[0].unloggedAt).toBeNull();
    expect(savedPiles([film('one', 0, { outcome: 'send', tickUuid: 'log' })], none)[0].unloggedAt).toBeNull();
    const pile = [film('one', 0), film('sent', 1, { outcome: 'send' })];
    expect(savedPiles(pile, ({ id }) => id === 'one')[0].unloggedAt).toBeNull();
  });

  it('keeps two days, two angles and two logs of one climb apart', () => {
    const clips = [
      film('today', 0),
      film('tomorrow', 24 * 60),
      film('steeper', 1, { angle: 45 }),
      film('logged', 2, { tickUuid: 'log' }),
      film('later log', 3, { tickUuid: 'other' }),
    ];
    const piles = savedPiles(clips, none);
    expect(piles).toHaveLength(5);
    expect(new Set(piles.map(({ key }) => key)).size).toBe(5);
  });
});

describe('the rows after a save', () => {
  it('puts every log and visit of a climb at one angle together, in the order they were filmed', () => {
    const piles = savedPiles(
      [
        film('one', 0, { tickUuid: 'log' }),
        film('steeper', 1, { angle: 45, tickUuid: 'steep' }),
        film('later log', 3, { tickUuid: 'other' }),
        film('tomorrow', 24 * 60),
        film('mirrored', 5, { isMirror: true }),
      ],
      none,
    );
    expect(piles).toHaveLength(5);
    expect(onePerClimb(piles).map(({ clips }) => clips.map(({ id }) => id))).toEqual([
      ['one', 'later log', 'tomorrow'],
      ['steeper'],
      ['mirrored'],
    ]);
  });
});

describe('a send that may be in the logbook already', () => {
  const sends = [{ project: { ...project, angle: 45, tickUuid: 'log' }, at }];
  it('counts the same climb at any angle on the same outing, and no other', () => {
    const book = { sends, since: -Infinity };
    expect(mayBeLogged(project, at - 3 * hour, book)).toBe(true);
    expect(mayBeLogged(project, at + 3 * hour, book)).toBe(true);
    expect(mayBeLogged(project, at + 24 * hour, book)).toBe(false);
    expect(mayBeLogged({ ...project, climbUuid: 'other' }, at, book)).toBe(false);
    expect(mayBeLogged({ ...project, boardName: 'tension' }, at, book)).toBe(false);
  });

  it('does not ask when the logbook on hand stops short of the video', () => {
    expect(mayBeLogged(project, at, { sends: [], since: at - hour })).toBe(true);
    expect(mayBeLogged(project, at, { sends: [], since: Infinity })).toBe(true);
    expect(mayBeLogged(project, at, { sends: [], since: at - 24 * hour })).toBe(false);
  });
});

describe('a night at the wall', () => {
  it('stays one pile past midnight, and splits when the climber was away for hours', () => {
    const late = 5.5 * 60;
    const clips = [film('before', late), film('sent', late + 40, { outcome: 'send' })];
    expect(new Date(clips[0].recordedAt).getDate()).not.toBe(new Date(clips[1].recordedAt).getDate());
    expect(savedPiles(clips, none)).toHaveLength(1);
    expect(savedPiles([film('one', 0), film('next', 6 * 60 + 1)], none)).toHaveLength(2);
  });
});

describe('the goes before a send', () => {
  it('counts every video of the visit, also from an earlier import or without a tick of its own', () => {
    const filmed = [film('last', 330), film('first', 0), film('mid', 200), film('later', 400)];
    expect(goesBefore(filmed, project, at + 340 * minute)).toEqual({ tries: 4, isTried: true });
    expect(goesBefore([], project, at)).toEqual({ tries: 1, isTried: false });
  });

  it('leaves out what a log counts already, another angle, another day and goes before the last send', () => {
    const logged = film('logged', 50, { tickUuid: 'log' });
    expect(goesBefore([logged, film('steeper', 55, { angle: 45 })], project, at + hour)).toEqual({
      tries: 1,
      isTried: true,
    });
    expect(goesBefore([film('yesterday', -24 * 60)], project, at)).toEqual({ tries: 1, isTried: true });
    const again = [film('one', 0), film('sent', 5, { outcome: 'send' }), film('lap', 20)];
    expect(goesBefore(again, project, at + 30 * minute).tries).toBe(2);
  });

  it('never counts one that nobody knows the time of, and never calls the send a flash next to it', () => {
    const undated = film('unknown', 50, { undated: { sessionId: null } });
    expect(goesBefore([undated], project, at + hour)).toEqual({ tries: 1, isTried: true });
    expect(goesBefore([undated, film('one', 40)], project, at + hour)).toEqual({ tries: 2, isTried: true });
  });

  it('knows nothing of the goes before a send without a time, beyond that there are other videos', () => {
    const undated = film('sent', 50, { undated: { sessionId: null }, outcome: 'send' });
    expect(goesBefore([undated], project, null)).toEqual({ tries: 1, isTried: false });
    expect(goesBefore([undated, film('one', 40)], project, null)).toEqual({ tries: 1, isTried: true });
  });
});
