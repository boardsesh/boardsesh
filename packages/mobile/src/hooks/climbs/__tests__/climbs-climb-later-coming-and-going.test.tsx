// @vitest-environment jsdom
//
// How the shelf comes in and goes, and when the first-connect card and the tips
// (`pending`) wait for it. When it is due: `use-climbs-climb-later.test.tsx`.

import { act } from '@testing-library/react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { describe, expect, it, vi } from 'vitest';
import {
  at,
  hold,
  kilter,
  MINUTE,
  mocks,
  openClimbs,
  pass,
  save,
  setAppState,
  setFocus,
  setUpShelf,
  tension,
} from './climbs-climb-later-harness';

const { readClimbLaterShelf } = await import('../../../lib/climb-later/climb-later-shelf-state');
const { CLIMB_LATER_ANSWER_MS, CLIMB_LATER_LANDING_MS } = await import('../use-climbs-climb-later');

const send = (climbUuid: string) =>
  act(() => climbLaterStore.noteTick({ boardType: 'kilter', climbUuid }, { status: 'send' }));

describe('useClimbsClimbLater, coming and going', () => {
  setUpShelf();

  describe('landing', () => {
    it('comes in with the rows or just after, and otherwise waits for the next visit to Climbs', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs({ climbCount: 0 });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
      pass(CLIMB_LATER_ANSWER_MS - 1);
      climbs.change({ climbCount: 20 });
      pass(CLIMB_LATER_LANDING_MS - 1);
      expect(climbs.shelf.pending).toBe(true);
      pass(1);
      expect(climbs.shelf.pending).toBe(false);
      mocks.fits.set('kilter', ['old']);
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(true);
    });

    it('never lands above a list that is not at its top', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs({ atTop: false });
      mocks.fits.set('kilter', ['old']);
      climbs.change({});
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });

    it('lets the other prompts through when the read fails or never answers', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs({ climbCount: 0 });
      mocks.failed = true;
      climbs.change({});
      expect(climbs.shelf.pending).toBe(false);
      climbs.close();
      mocks.failed = false;
      const again = openClimbs({ climbCount: 0 });
      expect(again.shelf.pending).toBe(true);
      pass(CLIMB_LATER_ANSWER_MS);
      expect(again.shelf.pending).toBe(false);
    });
  });

  it('waits for the saves to load, and holds the other prompts until then', () => {
    climbLaterStore.reset();
    const climbs = openClimbs({ climbCount: 0 });
    expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
    hold(save('old', at(24, 18)));
    expect(climbs.shelf).toMatchObject({ visible: true, pending: false });
  });

  it('steps aside for a name in search and keeps the other prompts waiting', () => {
    const climbs = openClimbs();
    climbs.see();
    climbs.change({ name: 'crimp' });
    expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
    climbs.change({ name: '' });
    expect(climbs.shelf.visible).toBe(true);
  });

  describe('when no unsent climb is saved any more', () => {
    // The list's answer is left as it was: the store alone has to take the shelf down.
    it.each([
      ['sent', () => send('old')],
      ['cleared', () => hold()],
    ])('goes with the last climb %s, and lets the other prompts in', (_how, empty) => {
      const climbs = openClimbs();
      climbs.see();
      empty();
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false, fitting: null });
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false, fitting: null });
    });

    it('goes also above rows the climber has scrolled to', () => {
      const climbs = openClimbs();
      climbs.see();
      climbs.change({ atTop: false });
      setFocus(false);
      send('old');
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, fitting: null });
    });

    it('never comes in, asks for nothing and holds nothing when every climb was sent before', () => {
      hold(save('old', at(24, 18), { isSent: true }), save('older', at(23, 18), { isSent: true }));
      const climbs = openClimbs();
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false, fitting: null });
      expect(climbs.pendings).not.toContain(true);
      expect(mocks.requested).toEqual([]);
    });

    it('does not bring yesterday back at another angle the day after', () => {
      mocks.fits.set('kilter', ['old', 'sent']);
      hold(save('old', at(24, 18)), save('sent', at(24, 17)));
      const climbs = openClimbs();
      climbs.see();
      setFocus(false);
      pass(5 * 60 * MINUTE);
      setFocus(true);
      send('sent');
      setFocus(false);
      vi.setSystemTime(at(26, 9));
      mocks.fits.delete('kilter');
      climbs.change({ board: { ...kilter, angle: 50 } });
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, fitting: null });
    });
  });

  describe('above rows the climber has scrolled to', () => {
    it('outstays its visit until the list is back at its top, without starting a new one', () => {
      const climbs = openClimbs();
      climbs.see();
      climbs.change({ atTop: false });
      setAppState('inactive', 'background');
      const leftAt = readClimbLaterShelf('ana').lastSeenAt;
      pass(40 * MINUTE);
      setAppState('active');
      expect(climbs.shelf).toMatchObject({ visible: true, fitting: { totalCount: 1 } });
      setFocus(false);
      expect(readClimbLaterShelf('ana').lastSeenAt).toBe(leftAt);
      climbs.change({ atTop: true });
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });

    it('stays over a new day too, and counts it once the list is back at its top', () => {
      const climbs = openClimbs();
      climbs.see();
      climbs.change({ atTop: false });
      setFocus(false);
      vi.setSystemTime(at(26, 9));
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: true, awaitingSight: false });
      expect(readClimbLaterShelf('ana').shownDay).toBe('2026-12-25');
      setFocus(false);
      climbs.change({ atTop: true });
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: true, awaitingSight: true });
    });
  });

  describe('holding the other prompts', () => {
    it.each([
      ['the saves', () => climbLaterStore.reset()],
      ['the climbs that fit', () => mocks.fits.delete('kilter')],
    ])('waits once for %s, and never takes the prompts away again', (_what, neverAnswer) => {
      act(() => neverAnswer());
      const climbs = openClimbs();
      expect(climbs.shelf.pending).toBe(true);
      pass(CLIMB_LATER_LANDING_MS);
      expect(climbs.shelf.pending).toBe(false);
      climbs.pendings.length = 0;
      setFocus(false);
      setFocus(true);
      setAppState('inactive', 'background', 'active');
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(climbs.pendings).not.toContain(true);
    });

    it('still brings the shelf up on a later visit after letting them through', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs();
      pass(CLIMB_LATER_LANDING_MS);
      mocks.fits.set('kilter', ['old']);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(true);
    });

    it('does not take them away to find that nothing fits', () => {
      mocks.fits.set('kilter', []);
      const climbs = openClimbs();
      climbs.pendings.length = 0;
      setFocus(false);
      setFocus(true);
      expect(climbs.pendings).not.toContain(true);
    });

    it('keeps holding them while a shelf that is up is read at another angle', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.delete('kilter');
      climbs.pendings.length = 0;
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(climbs.pendings).not.toContain(false);
      pass(CLIMB_LATER_LANDING_MS);
      expect(climbs.shelf.pending).toBe(false);
    });

    it('does so too on a board where it once let them through before the shelf came up', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs();
      pass(CLIMB_LATER_LANDING_MS);
      mocks.fits.set('kilter', ['old']);
      setFocus(false);
      setFocus(true);
      climbs.see();
      mocks.fits.delete('kilter');
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
    });

    it('holds them for a board it has not looked at yet', () => {
      mocks.fits.set('kilter', []);
      const climbs = openClimbs();
      expect(climbs.shelf.pending).toBe(false);
      climbs.change({ board: tension });
      expect(climbs.shelf.pending).toBe(true);
    });

    it('waits for the saves with no signal too, and no longer than with one', () => {
      climbLaterStore.reset();
      mocks.offline = true;
      const climbs = openClimbs({ climbCount: 0 });
      pass(CLIMB_LATER_ANSWER_MS - 1);
      expect(climbs.shelf.pending).toBe(true);
      pass(1);
      expect(climbs.shelf.pending).toBe(false);
    });

    it('lets them through, and asks for nothing, on a server without Climb later', () => {
      climbLaterStore.reset();
      climbLaterStore.markUnsupported();
      const climbs = openClimbs({ climbCount: 0 });
      // Nor does a return to the app render Climbs for it.
      setAppState('inactive', 'background', 'active');
      expect(climbs.pendings).toEqual([false]);
      expect(mocks.requested).toEqual([]);
    });

    it('comes down when the server turns out to have no Climb later', () => {
      const climbs = openClimbs();
      climbs.see();
      act(() => climbLaterStore.markUnsupported());
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });

    it('holds them while nobody knows who is signed in, unless there is no signal', () => {
      mocks.userId = null;
      const climbs = openClimbs();
      expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
      mocks.offline = true;
      climbs.change({});
      expect(climbs.shelf.pending).toBe(false);
    });
  });

  describe('with nothing saved', () => {
    it('renders Climbs no more than the visit itself does, and a first save there holds nothing', () => {
      hold();
      const climbs = openClimbs();
      expect(climbs.pendings).toEqual([false]);
      climbs.pendings.length = 0;
      setAppState('inactive', 'background', 'active');
      expect(climbs.pendings).toEqual([]);
      setFocus(false);
      setFocus(true);
      // One each for losing and gaining focus.
      expect(climbs.pendings).toEqual([false, false]);
      hold(save('fresh', at(25, 10)));
      expect(climbs.pendings).not.toContain(true);
    });
  });
});
