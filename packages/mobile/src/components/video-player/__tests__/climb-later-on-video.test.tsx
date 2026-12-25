// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { lose, resetSaves, saves } from './fake-climb-later';
import { AWAY, has, player, plays, press, settled, startOver, watch, words } from './watching';

import { NAMED_BOARD, ownVideo, takenDown, theirVideo } from '../../../dev/fixtures/videos';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { native, styleOf } from '../../video-post/__tests__/fake-native';
import { storyColors } from '../../story-player/story-palette';
import { useClimbLaterOnVideo } from '../use-climb-later-on-video';
import { VideoScreen } from '../VideoScreen';

const LATER = 'Climb later';
const SAVED_TO = 'Saved to Climb later';
const FAILED = "That didn't save. Try again.";
const FULL = 'Your Climb later list is full. Take some climbs off, then try again.';
const STILL_SAVED = 'The climb is still saved. Try again.';
const sheet = { current: false };
const page = { isWanted: true, isGone: false, isCovered: false, isSheetOpen: sheet, onSeeList: () => {} };
const text = () => document.body.textContent ?? '';
const button = () => screen.getByRole('button', { name: LATER });
/** The word below, whether it is on, and the circle it is on. */
const looks = () => {
  const circle = [...button().querySelectorAll('[data-style]')].map(styleOf).find(({ borderRadius }) => borderRadius);
  return [button().textContent, button().getAttribute('aria-selected'), circle?.backgroundColor];
};
const VIOLET = storyColors.fill;
const DARK = 'rgba(20, 20, 20, 0.45)';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  startOver();
  resetSaves();
  sheet.current = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe('Climb later on a video', () => {
  it('is violet until the climb is saved, and dark and filled after', async () => {
    await watch();
    expect(looks()).toEqual([LATER, 'false', VIOLET]);
    press(LATER);
    expect(looks()).toEqual(['Saved', 'true', DARK]);
    press(LATER);
    expect(looks()).toEqual([LATER, 'false', VIOLET]);
    expect(saves.taps.map(({ action, source }) => [action, source])).toEqual([
      ['added', 'video'],
      ['removed', 'video'],
    ]);
  });

  it('opens on Saved for a climb that was saved anywhere else', async () => {
    saves.uuids.add('climb-1');
    await watch();
    expect(looks()).toEqual(['Saved', 'true', DARK]);
    expect(text()).not.toContain(SAVED_TO);
  });

  it('never stops the video, or starts one that is paused', async () => {
    await watch();
    await plays();
    press(LATER);
    press('See list');
    press(LATER);
    expect(player().playing).toBe(true);
    finger.taps();
    press(LATER);
    expect(player().playing).toBe(false);
  });

  it('is the last one in the rail, right above the picture of the climb', async () => {
    app.compare = vi.fn();
    await watch();
    const compare = screen.getByRole('button', { name: 'Compare' });
    expect(compare.nextElementSibling).toBe(button());
    expect(button().nextElementSibling).toBe(screen.getByTestId('climb picture'));
  });

  it('keeps the angle and the side of the video, also while this phone looks for the climb', async () => {
    app.knowsClimb = false;
    await watch(shownRow(row({ angle: 25, isMirror: true })));
    expect(screen.queryByTestId('climb picture')).toBeNull();
    press(LATER);
    expect(saves.taps[0]?.climb).toEqual({ boardType: 'kilter', climbUuid: 'climb-1', angle: 25, isMirror: true });
  });

  it('goes away with the rest below 1×, and comes back with it', async () => {
    await watch();
    await plays();
    press('Half speed');
    expect(words()).toEqual(AWAY);
    expect(screen.getByTestId('page-words').contains(button())).toBe(true);
  });
});

describe('the line after a tap', () => {
  it('stands under the board for five seconds, and leads to the list', async () => {
    await watch();
    expect(text()).toContain('Kilter');
    press(LATER);
    expect(text()).toContain(SAVED_TO);
    expect(text()).toContain('Kilter');
    press('See list');
    expect(saves.listOpened).toBe(1);
    await pass(4_900);
    expect(has('See list')).toBe(true);
    await pass(200);
    expect(text()).not.toContain(SAVED_TO);
    expect(text()).toContain('Kilter');
  });

  it('starts its five seconds again for another save, and goes at once when the climb is taken off', async () => {
    await watch();
    press(LATER);
    await pass(3_000);
    press(LATER);
    expect(text()).not.toContain(SAVED_TO);
    press(LATER);
    await pass(3_000);
    expect(text()).toContain(SAVED_TO);
    await pass(2_100);
    expect(text()).not.toContain(SAVED_TO);
  });

  it('is read out, and stays for a screen reader, which needs longer to get to See list', async () => {
    app.screenReader = true;
    await watch();
    press(LATER);
    await pass(60_000);
    expect(has('See list')).toBe(true);
    press(LATER);
    expect(has('See list')).toBe(false);
    expect(native.said).toEqual(['Saved to Climb later', 'Removed from Climb later']);
  });

  it.each([
    ['with a screen reader, for which the line never goes away', true],
    ['without one', false],
  ])('leaves the way to the gym open %s', async (_who, hasScreenReader) => {
    app.screenReader = hasScreenReader;
    await watch(shownRow(row({ board: NAMED_BOARD })));
    app.pushed = [];
    press(LATER);
    // The names have just moved, and a finger on its way somewhere else is not on the gym.
    await pass(1_000);
    expect(text()).toContain(SAVED_TO);
    press('Open Blochaus');
    await settled();
    expect(app.pushed).toEqual([{ pathname: '/gyms/[gym]', params: { gym: NAMED_BOARD.gymUuid } }]);
  });

  it('says that it did not save, and the button is back where it was', async () => {
    await watch();
    press(LATER);
    lose('failed');
    expect(looks()).toEqual([LATER, 'false', VIOLET]);
    expect(text()).toContain(FAILED);
    expect(has('See list')).toBe(false);
    expect(native.said.at(-1)).toBe(FAILED);
    await pass(5_100);
    expect(text()).not.toContain(FAILED);
  });

  it('leads to the list when that is full, because that is where to take some off', async () => {
    await watch();
    press(LATER);
    lose('full');
    expect(text()).toContain(FULL);
    press('See list');
    expect(saves.listOpened).toBe(1);
  });

  it('is a dialog when they left before it failed', async () => {
    const { unmount } = await watch();
    press(LATER);
    unmount();
    lose('failed');
    await settled();
    expect([app.told, app.toldAbout]).toEqual([[FAILED], ['Floats Your Boat']]);
  });

  it('says that the climb is still saved when it did not come off', async () => {
    saves.uuids.add('climb-1');
    await watch();
    press(LATER);
    lose('failed');
    expect(looks()).toEqual(['Saved', 'true', DARK]);
    expect(text()).toContain(STILL_SAVED);
    expect(native.said.at(-1)).toBe(STILL_SAVED);
  });

  it('is a dialog when something covers the page, and the line is gone when they are back', async () => {
    app.screenReader = true;
    const { rerender } = await watch();
    press(LATER);
    app.focused = false;
    rerender(<VideoScreen id="video-1" onClose={() => {}} />);
    const saidBefore = [...native.said];
    lose('failed');
    await settled();
    expect([app.told, app.toldAbout, native.said]).toEqual([[FAILED], ['Floats Your Boat'], saidBefore]);
    app.focused = true;
    rerender(<VideoScreen id="video-1" onClose={() => {}} />);
    expect(text()).not.toContain(SAVED_TO);
    expect(looks()).toEqual([LATER, 'false', VIOLET]);
  });

  it('leaves the line of the next climb alone when the one before it did not save', async () => {
    const next = { ...theirVideo().climb, uuid: 'climb-2', name: 'The Next One' };
    const { result, rerender } = renderHook((video: ShownVideo) => useClimbLaterOnVideo(video, page), {
      initialProps: theirVideo(),
    });
    act(() => result.current.button?.onPress());
    rerender(theirVideo({ climb: next }));
    act(() => result.current.button?.onPress());
    const saidBefore = [...native.said];
    lose('failed', 0);
    await settled();
    expect([result.current.line?.words, result.current.button?.selected]).toEqual([SAVED_TO, true]);
    expect([app.told, app.toldAbout, native.said]).toEqual([[FAILED], [theirVideo().climb.name], saidBefore]);
  });

  it('gives See list the way out of the player of the climb', async () => {
    const leaveClimb = () => {};
    await watch(undefined, { leaveClimb });
    expect(saves.leaveClimb).toBe(leaveClimb);
  });

  it('is about the climb that was saved, and not about the next one', () => {
    const next = { ...theirVideo().climb, uuid: 'climb-2' };
    const { result, rerender } = renderHook((video: ShownVideo) => useClimbLaterOnVideo(video, page), {
      initialProps: theirVideo(),
    });
    act(() => result.current.button?.onPress());
    expect(result.current.line?.words).toBe(SAVED_TO);
    rerender(theirVideo({ climb: next }));
    expect([result.current.line, result.current.button?.selected]).toEqual([null, false]);
  });
});

describe('where there is nothing to save', () => {
  /** On the rail, and in the sheet of the climb. */
  const ways = (video: ShownVideo, more: { isWanted?: boolean; isGone?: boolean } = {}) => {
    const { result, unmount } = renderHook(() => useClimbLaterOnVideo(video, { ...page, ...more }));
    const { button: inRail, inSheet } = result.current;
    unmount();
    return [inRail !== null, inSheet !== null];
  };
  const { climb } = theirVideo();

  it('has both ways on the video of somebody else, and only the sheet on their own', () => {
    expect(ways(theirVideo())).toEqual([true, true]);
    expect(ways(ownVideo({ kind: 'live' }))).toEqual([false, true]);
  });

  it('has no button on a video that is gone or taken down', () => {
    expect(ways(theirVideo(), { isGone: true })).toEqual([false, true]);
    expect(ways(theirVideo({ stage: takenDown('CHECKING') }))).toEqual([false, true]);
  });

  it.each([
    ['for an admin who looks at a report', theirVideo(), { isWanted: false }],
    ['for a climb without an id', theirVideo({ climb: { ...climb, uuid: '' } }), {}],
    ['on a wall they can not see', theirVideo({ climb: { ...climb, name: null } }), {}],
  ])('has neither %s', (_where, video, more) => expect(ways(video, more)).toEqual([false, false]));

  it('has neither when signed out, or on a server from before Climb later', async () => {
    saves.isReady = false;
    expect(ways(theirVideo())).toEqual([false, false]);
    await watch();
    expect(has(LATER)).toBe(false);
  });

  it('is not on the page of a video of their own', async () => {
    await watch(shownRow(myRow()));
    expect(has(LATER)).toBe(false);
  });

  it('is not on the page of an admin who looks at a report', async () => {
    await watch(shownRow(row()), { review: { askForLinks: async () => ({}) as never } });
    expect(has(LATER)).toBe(false);
  });

  it('is not on the page of a video the server no longer has', async () => {
    app.links = async () => {
      throw Object.assign(new Error('no'), {
        response: { status: 200, errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
      });
    };
    await watch();
    expect(text()).toContain('This video isn’t available any more.');
    expect(has(LATER)).toBe(false);
  });
});

it('says why in the sheet, where the line under it can not be seen', () => {
  const { result } = renderHook(() => useClimbLaterOnVideo(ownVideo({ kind: 'live' }), page));
  act(() => result.current.inSheet?.onPress());
  expect(result.current.inSheet).toMatchObject({ isSaved: true, problem: null });
  lose('failed');
  expect(result.current.inSheet).toMatchObject({ isSaved: false, problem: FAILED });
  act(() => result.current.inSheet?.onPress());
  lose('full');
  expect(result.current.inSheet?.problem).toBe('Your list is full. Take some climbs off.');
  expect(native.said.at(-1)).toBe(FULL);
});

it.each([
  ['ios', true, true],
  ['android', false, true],
  // The page has nothing that Android reads out by itself.
  ['android', true, false],
] as const)('on %s it is %s that the app itself says why, with the sheet open: %s', (os, isSaid, isSheetOpen) => {
  native.os = os;
  sheet.current = isSheetOpen;
  const { result } = renderHook(() => useClimbLaterOnVideo(theirVideo(), page));
  for (const [reason, why] of [
    ['failed', FAILED],
    ['full', FULL],
  ] as const) {
    act(() => result.current.inSheet?.onPress());
    lose(reason);
    expect(native.said.at(-1)).toBe(isSaid ? why : SAVED_TO);
  }
});
