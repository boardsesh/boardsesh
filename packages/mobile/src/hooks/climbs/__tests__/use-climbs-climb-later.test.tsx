// @vitest-environment jsdom
//
// Which day, visit, board and account the shelf shows on, and hiding it. Coming
// in and going: `climbs-climb-later-coming-and-going.test.tsx`.

import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  shownEvents,
  tension,
} from './climbs-climb-later-harness';

const { readClimbLaterShelf, setClimbLaterShelfHidden } =
  await import('../../../lib/climb-later/climb-later-shelf-state');

describe('useClimbsClimbLater', () => {
  setUpShelf();

  it('shows once a day: seen, still there for the visit, gone after it, back tomorrow', () => {
    const climbs = openClimbs();
    expect(climbs.shelf).toMatchObject({ visible: true, pending: false, awaitingSight: true });
    climbs.see();
    expect(climbs.shelf).toMatchObject({ visible: true, awaitingSight: false });
    expect(shownEvents()).toEqual([['Climb Later Shelf Shown', { climbs: 1 }]]);

    setFocus(false);
    pass(29 * MINUTE);
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);

    setFocus(false);
    pass(31 * MINUTE);
    setFocus(true);
    expect(climbs.shelf).toMatchObject({ visible: false, pending: false });

    setFocus(false);
    vi.setSystemTime(at(26, 9));
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
    climbs.see();
    expect(shownEvents()).toHaveLength(2);
  });

  it('does not use up the day until half of it has been on screen', () => {
    const climbs = openClimbs();
    setFocus(false);
    pass(5 * 60 * MINUTE);
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
    expect(readClimbLaterShelf('ana').shownDay).toBeNull();
  });

  it('never takes it away for time while the climber is on Climbs, and counts from when they leave', () => {
    const climbs = openClimbs();
    climbs.see();
    pass(2 * 60 * MINUTE);
    expect(climbs.shelf.visible).toBe(true);
    setFocus(false);
    pass(20 * MINUTE);
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
  });

  it('keeps a visit past midnight from using up the day after', () => {
    vi.setSystemTime(at(25, 23, 50));
    const climbs = openClimbs();
    climbs.see();
    setFocus(false);
    vi.setSystemTime(at(26, 0, 10));
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
    setFocus(false);
    expect(readClimbLaterShelf('ana')).toMatchObject({ shownDay: '2026-12-25', lastSeenAt: at(26, 0, 10) });
    expect(shownEvents()).toHaveLength(1);
    vi.setSystemTime(at(26, 18));
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
  });

  it('goes on after the app was killed within the half hour, and counts one showing', () => {
    const before = openClimbs();
    before.see();
    before.close();
    pass(10 * MINUTE);
    const after = openClimbs();
    expect(after.shelf.visible).toBe(true);
    after.see();
    expect(shownEvents()).toHaveLength(1);
  });

  describe('leaving the app', () => {
    it('judges again on the way back from the background, not after a glance at Control Center', () => {
      const climbs = openClimbs();
      climbs.see();
      setAppState('inactive');
      pass(40 * MINUTE);
      setAppState('active');
      expect(climbs.shelf.visible).toBe(true);
      setAppState('inactive', 'background');
      pass(40 * MINUTE);
      setAppState('active');
      expect(climbs.shelf.visible).toBe(false);
    });

    it('does not take the inactive moment on the way back for a visit', () => {
      const climbs = openClimbs();
      climbs.see();
      setAppState('inactive', 'background');
      pass(5 * 60 * MINUTE);
      setAppState('inactive', 'active');
      expect(climbs.shelf.visible).toBe(false);
    });
  });

  describe('switching boards', () => {
    beforeEach(() => {
      hold(save('old', at(24, 18)), save('other', at(24, 17), { boardType: 'tension' }));
    });

    it('draws nothing where nothing fits, and is back on switching back', () => {
      mocks.fits.set('tension', []);
      const climbs = openClimbs();
      climbs.see();
      climbs.change({ board: tension });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      pass(5 * MINUTE);
      climbs.change({ board: kilter });
      expect(climbs.shelf.visible).toBe(true);
      expect(shownEvents()).toHaveLength(1);
    });

    it('counts a long spell on the first board as part of the visit', () => {
      mocks.fits.set('tension', ['other']);
      const climbs = openClimbs();
      climbs.see();
      pass(60 * MINUTE);
      climbs.change({ board: tension });
      expect(climbs.shelf.visible).toBe(true);
      expect(climbs.shelf.fitting?.climbs.map((climb) => climb.uuid)).toEqual(['other']);
    });

    it('does not use the day when nothing fits', () => {
      mocks.fits.set('tension', []);
      const climbs = openClimbs({ board: tension });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(readClimbLaterShelf('ana')).toEqual({ hidden: false, shownDay: null, lastSeenAt: null });
      climbs.change({ board: kilter });
      expect(climbs.shelf.visible).toBe(true);
    });

    it('shows nothing of the angle before while another one is read, or when that read fails', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.delete('kilter');
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(climbs.shelf).toMatchObject({ visible: false, fitting: null });
      mocks.fits.set('kilter', ['old']);
      climbs.change({});
      expect(climbs.shelf).toMatchObject({ visible: true, fitting: { angle: 45, boardInput: { activeAngle: 45 } } });
      expect(shownEvents()).toHaveLength(1);

      mocks.fits.delete('kilter');
      mocks.failed = true;
      climbs.change({ board: { ...kilter, angle: 50 } });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false, fitting: null });
    });

    it('stays with only new saves left when the angle changes', () => {
      mocks.fits.set('kilter', ['fresh', 'old']);
      hold(save('fresh', at(25, 9, 50)), save('old', at(24, 18)));
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.set('kilter', ['fresh']);
      hold(save('fresh', at(25, 9, 50)));
      climbs.change({});
      expect(climbs.shelf.visible).toBe(true);
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(climbs.shelf).toMatchObject({ visible: true, fitting: { angle: 45, climbs: [{ uuid: 'fresh' }] } });
    });

    it('does not count a board or angle picked away from Climbs as a sight of the shelf', () => {
      const climbs = openClimbs();
      climbs.see();
      setFocus(false);
      const leftAt = readClimbLaterShelf('ana').lastSeenAt;
      pass(10 * MINUTE);
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(readClimbLaterShelf('ana').lastSeenAt).toBe(leftAt);
      // Nor the next look at Climbs, when there is nothing left to show.
      hold();
      setFocus(true);
      pass(10 * MINUTE);
      setFocus(false);
      expect(readClimbLaterShelf('ana').lastSeenAt).toBe(leftAt);
    });

    it("never draws another board's or another account's climbs while its own are read", () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.delete('tension');
      climbs.change({ board: tension });
      expect(climbs.shelf).toMatchObject({ visible: false, fitting: null });
      climbs.change({ board: kilter });
      expect(climbs.shelf.visible).toBe(true);
      mocks.fits.delete('kilter');
      mocks.userId = 'ben';
      climbs.change({});
      expect(climbs.shelf).toMatchObject({ visible: false, fitting: null });
    });
  });

  describe('saving climbs', () => {
    it('stays away after a first save, until half an hour has passed and Climbs is opened again', () => {
      hold();
      const climbs = openClimbs();
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.requested).toEqual([]);

      setFocus(false);
      mocks.fits.set('kilter', ['fresh']);
      hold(save('fresh', at(25, 10)));
      pass(MINUTE);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(false);
      pass(40 * MINUTE);
      expect(climbs.shelf.visible).toBe(false);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(true);
    });

    it('leaves a save from minutes ago alone on a first open', () => {
      mocks.fits.set('kilter', ['fresh']);
      hold(save('fresh', at(25, 9, 50)));
      expect(openClimbs().shelf).toMatchObject({ visible: false, pending: false });
      expect(shownEvents()).toHaveLength(0);
    });

    it('puts a new save in front while it is up', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.set('kilter', ['fresh', 'old']);
      hold(save('fresh', at(25, 10)), save('old', at(24, 18)));
      climbs.change({});
      expect(climbs.shelf.fitting?.climbs.map((climb) => climb.uuid)).toEqual(['fresh', 'old']);
    });

    it('does not come back for a new save once used, emptied or hidden', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.set('kilter', []);
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
      mocks.fits.set('kilter', ['fresh']);
      hold(save('fresh', at(25, 10)));
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(false);

      act(() => setClimbLaterShelfHidden('ana', true));
      vi.setSystemTime(at(27, 10));
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });

    it('leaves out a climb sent at an angle the list’s own filter did not look at, also by a duplicate', () => {
      mocks.fits.set('tension', ['sent', 'listed', 'open']);
      hold(
        save('sent', at(24, 18), { boardType: 'tension', isSent: true }),
        save('tapped', at(24, 17), { boardType: 'tension', canonicalUuid: 'listed', isSent: true }),
        save('open', at(24, 16), { boardType: 'tension' }),
      );
      const { shelf } = openClimbs({ board: tension });
      expect(shelf).toMatchObject({ visible: true, fitting: { totalCount: 1 } });
      expect(shelf.fitting?.climbs.map(({ uuid }) => uuid)).toEqual(['open']);
    });
  });

  describe('hiding', () => {
    it('hides it on every board, lets the next prompt in, and Undo brings it straight back', () => {
      const climbs = openClimbs();
      climbs.see();
      act(() => climbs.shelf.onHide());
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.track).toHaveBeenLastCalledWith('Climb Later Shelf Tapped', { target: 'hide', position: null });
      const [message, , , undo] = mocks.showToast.mock.calls[0];
      expect(message).toBe('climbLater.shelf.hiddenToast');
      act(() => void undo.onPress());
      expect(climbs.shelf.visible).toBe(true);
      expect(shownEvents()).toHaveLength(1);
    });

    it('comes back with an Undo tapped after leaving Climbs and opening it again', () => {
      const climbs = openClimbs();
      climbs.see();
      act(() => climbs.shelf.onHide());
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(false);
      act(() => void mocks.showToast.mock.calls[0][3].onPress());
      expect(climbs.shelf.visible).toBe(true);
    });

    it('asks for nothing while hidden', () => {
      act(() => setClimbLaterShelfHidden('ana', true));
      const climbs = openClimbs();
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.requested).toEqual([]);
    });

    it('stays hidden on other days and boards', () => {
      const climbs = openClimbs();
      act(() => climbs.shelf.onHide());
      setFocus(false);
      vi.setSystemTime(at(28, 10));
      climbs.change({ board: tension });
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });
  });

  describe('two accounts on one phone', () => {
    it('gives each its own day and its own ✕', () => {
      const climbs = openClimbs();
      climbs.see();
      act(() => climbs.shelf.onHide());
      mocks.userId = 'ben';
      climbs.change({});
      expect(climbs.shelf.visible).toBe(true);
      climbs.see();
      expect(shownEvents()).toHaveLength(2);
      mocks.userId = 'ana';
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
    });

    it('is nothing to a signed-out climber', () => {
      mocks.isAuthenticated = false;
      expect(openClimbs().shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.requested).toEqual([]);
    });
  });
});
