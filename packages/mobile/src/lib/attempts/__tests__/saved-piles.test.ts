import { describe, expect, it } from 'vitest';
import { mayBeLogged, savedPiles } from '../saved-piles';
import { fixture, project } from './fixtures';

const at = new Date(2026, 11, 21, 18).getTime();
const minute = 60_000;
const hour = 60 * minute;
const none = new Set<string>();
const film = (id: string, minutes: number, patch = {}) => ({
  ...fixture({ recordedAt: at + minutes * minute, ...patch }),
  id,
  local: true,
  cloud: false,
});

describe('what one save filed', () => {
  it('asks once per climb and day for the send nobody logged, with the try it took', () => {
    const [pile, ...others] = savedPiles(
      [film('sent', 9, { outcome: 'send' }), film('one', 0), film('two', 4), film('after', 12)],
      none,
    );
    expect(others).toEqual([]);
    expect(pile.clips.map(({ id }) => id)).toEqual(['one', 'two', 'sent', 'after']);
    expect(pile.unlogged).toEqual({ at: at + 9 * minute, tries: 3 });
    // Only the climb: this object goes on to other screens, and one video's own details must not.
    expect(pile.project).toEqual(project);
  });

  it('asks nothing for attempts, for a send with a log, or once one of the videos is settled', () => {
    expect(savedPiles([film('one', 0)], none)[0].unlogged).toBeNull();
    expect(savedPiles([film('one', 0, { outcome: 'send', tickUuid: 'log' })], none)[0].unlogged).toBeNull();
    const pile = [film('one', 0), film('sent', 1, { outcome: 'send' })];
    expect(savedPiles(pile, new Set(['one']))[0].unlogged).toBeNull();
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
