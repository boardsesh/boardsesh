// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { button, has, menuOf, phone, pickSpeed, press, settled } from './sorting-harness';
import { answered, calls, phoneLibrary, plays, read, remember, show, startSorting, video } from './sorting-review';

import type { VideoReview } from '../../attempts/use-video-review';
import { alive, becomes, mostWhile, players, reports } from '../../video-compare/__tests__/fake-video';
import { finger } from '../../video-player/__tests__/fake-gestures';
import { list } from '../../video-player/__tests__/fake-list';
import { appGoes, native, styleOf } from '../../video-post/__tests__/fake-native';

/** The scan offers the seconds from 3 to 19 of the first video, and they took them or not. */
const offers = (isTaken: boolean, changeTrim = vi.fn()): Partial<VideoReview> => {
  const cut = new Map([['one', { startMs: 3000, endMs: 19_000 }]]);
  const trims = { offered: cut, selected: isTaken ? cut : new Map() };
  const endings = { trims } as unknown as VideoReview['endings'];
  return { endings, changeTrim, trimmed: isTaken, ...(isTaken && { endingLoop: [3, 19] }) };
};

beforeEach(startSorting);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('sorting: playing', () => {
  it('starts by itself without sound, out of sight of session replay', async () => {
    await show();
    await plays('one');
    expect(video()).toMatchObject({ playing: true, muted: true, currentTime: 0 });
    expect(screen.getByTestId('watch-stage').closest('[data-testid="masked"]')).toBeTruthy();
    await press('Turn sound on');
    expect(video().muted).toBe(false);
  });

  it('shows the verified playback length while the slow-motion movie opens', async () => {
    await show([read('one', { durationMs: 90_000 }, { playbackMs: 17_000 })]);
    expect(screen.getByTestId('scrubber').textContent).toContain('of 17');
  });

  it('waits for a tap when the phone reduces motion', async () => {
    phone.reducesMotion = true;
    await show();
    await plays('one');
    expect(video().playing).toBe(false);
    finger.taps();
    expect(video().playing).toBe(true);
  });

  it('has every speed of the posted player, frame steps and the line', async () => {
    await show();
    await plays('one');
    for (const [name, rate] of [
      ['Double speed', 2],
      ['Half speed', 0.5],
      ['Quarter speed', 0.25],
      ['Three-quarter speed', 0.75],
    ] as const) {
      await pickSpeed(name);
      expect(video().playbackRate).toBe(rate);
    }
    finger.taps();
    await press('Forward one frame');
    expect(video().currentTime).toBeCloseTo(1 / 30, 2);
    await press('go to 9');
    expect(video().currentTime).toBe(9);
  });

  it('goes from a found finish to the trim and back to the original without leaving', async () => {
    const shows = await show(undefined, { endingLoop: [13, 18] });
    await plays('one');
    const finish = video();
    expect(finish.currentTime).toBe(13);
    reports('one.mp4', 17.95, 18.02);
    expect(finish.currentTime).toBe(13);

    await shows(offers(true));
    await plays('one');
    const trim = video();
    expect(finish.released).toBe(true);
    expect(trim.currentTime).toBe(3);
    reports('one.mp4', 18.95, 19.02);
    expect(trim.currentTime).toBe(3);

    await shows({});
    await plays('one');
    expect(trim.released).toBe(true);
    expect(video().currentTime).toBe(0);
    expect(alive()).toHaveLength(1);
  });

  it('lets go of the finish with the line, and Loop goes back to it', async () => {
    await show(undefined, { endingLoop: [13, 18] });
    await plays('one');
    finger.taps();
    await press('Speed');
    expect(button('Loop this part').getAttribute('aria-selected')).toBe('true');
    await press('grab the line');
    await press('go to 9');
    await press('let go of the line');
    expect(button('Loop this part').getAttribute('aria-selected')).toBe('false');
    expect(video().currentTime).toBe(9);
    await press('Loop this part');
    expect(video().currentTime).toBe(13);
  });

  it('stays where they left it when a finish is found later', async () => {
    await show(undefined, { endingLoop: [13, 18], initialTime: 4 });
    await plays('one');
    expect(video()).toMatchObject({ currentTime: 4, playing: false });
    await press('Speed');
    expect(button('Loop this part').getAttribute('aria-selected')).toBe('false');
    await press('Loop this part');
    expect(video().currentTime).toBe(13);
  });

  it('says at which moment of the whole recording they left it', async () => {
    const shows = await show(undefined, offers(true));
    await plays('one');
    reports('one.mp4', 9.28);
    await shows({ ...offers(true), focused: true });
    cleanup();
    expect(remember).toHaveBeenCalledOnce();
    const [seconds, clip] = remember.mock.calls[0];
    expect(seconds).toBeCloseTo(9.28);
    expect(clip?.id).toBe('one');
  });

  it('gives its player back under another screen, and stands at the same frame after it', async () => {
    const shows = await show();
    await plays('one');
    reports('one.mp4', 4);
    await shows({ focused: false });
    expect(alive()).toHaveLength(0);
    await shows({ focused: true });
    await plays('one');
    expect(video()).toMatchObject({ currentTime: 4, playing: false });
  });

  it('is at the same frame when the phone took the decoder in the background', async () => {
    vi.useFakeTimers();
    await show();
    await plays('one');
    reports('one.mp4', 3.25);
    const first = video();
    appGoes('background');
    expect(first.playing).toBe(false);
    becomes('one.mp4', 'error');
    appGoes('active');
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    expect(first.released).toBe(true);
    await plays('one');
    expect(video()).not.toBe(first);
    expect(video().currentTime).toBe(3.25);
  });

  it('says that a file is missing or broken, without its address, and can try again', async () => {
    phoneLibrary.uri.mockReturnValue(null);
    const shows = await show([read('one', { missing: true })]);
    expect(screen.getByText('File missing')).toBeTruthy();
    expect(players).toHaveLength(0);
    phoneLibrary.uri.mockImplementation((id) => `file:///${id}.mp4`);
    await shows({}, [read('one')]);
    becomes('one.mp4', 'error');
    await settled();
    expect(document.body.textContent).not.toContain('file:');
    await press('Try again');
    expect(alive()).toHaveLength(1);
  });

  it('never opens anything for an account that signed out', async () => {
    phoneLibrary.current.mockReturnValue(false);
    await show();
    expect(phoneLibrary.uri).not.toHaveBeenCalled();
    expect(players).toHaveLength(0);
  });
});

describe('sorting: answers and pages', () => {
  const three = [read('one', {}, { outcome: 'send' }), read('two', { outcome: 'try' }), read('three')];

  it('shows a guess apart from an answer, and says so to a screen reader', async () => {
    await show(three);
    const answers = (page: number) =>
      [...screen.getByTestId(`page ${page}`).querySelectorAll('[data-testid^="sort-"]')].map((each) => [
        each.getAttribute('aria-label')?.replace(/, The ridge, .*/, ''),
        each.getAttribute('aria-selected'),
      ]);
    expect(answers(0)).toEqual([
      ['Attempt', 'false'],
      ['Send, Suggested', 'false'],
    ]);
    expect(screen.getByTestId('page 0').textContent).toContain('1 of 3');
    await list.dragsTo(1);
    expect(answers(1)).toEqual([
      ['Attempt', 'true'],
      ['Send', 'false'],
    ]);
  });

  it('never shows what the finish scan saw as an answer', async () => {
    const hints = new Map([['one', { priority: 'possible' }]]);
    const endings = { hints } as unknown as VideoReview['endings'];
    await show([read('one')], { endings, endingLoop: [13, 18] });
    for (const answer of screen.getAllByTestId(/^sort-/)) {
      expect(answer.getAttribute('aria-selected')).toBe('false');
      expect(answer.getAttribute('aria-label')).not.toContain('Suggested');
    }
  });

  it.each([
    ['send', 'Looks like a send'],
    ['check', 'Check the finish'],
  ] as const)('says the hint of its row, %s, without answering', async (hint, words) => {
    await show([read('one', {}, { hint })]);
    expect(screen.getByText(new RegExp(words))).toBeTruthy();
    for (const answer of screen.getAllByTestId(/^sort-/)) {
      expect(answer.getAttribute('aria-selected')).toBe('false');
      expect(answer.getAttribute('aria-label')).not.toContain('Suggested');
    }
  });

  it('keeps "Suggested" beside the climb it is about, and away from the hint', async () => {
    await show([read('one', {}, { hint: 'send', evidence: 'log' })]);
    expect(screen.getByText(/Suggested · .*Looks like a send/)).toBeTruthy();
  });

  it('stays on its page while an answer is written', async () => {
    const shows = await show(three, { busy: true });
    await list.dragsTo(1);
    expect(screen.getByTestId('pages').dataset.offset).toBe('0');
    await shows({ busy: false });
    await list.dragsTo(1);
    expect(screen.getByTestId('pages').dataset.offset).not.toBe('0');
  });

  it('keeps "1 of 3" between the buttons, however many there are', async () => {
    const shows = await show(three);
    const place = () => {
      const { left, right } = styleOf(screen.getByTestId('page 0').querySelector('[data-testid="page-title"]'));
      return [left, right];
    };
    // A button of 44 and 8 of air. On the right the sound and ⋯, and then Undo as well.
    expect(place()).toEqual([52, 104]);
    await shows({ canUndo: true });
    expect(place()).toEqual([52, 156]);
  });

  it('goes on with the next one after an answer, and never has more than two players', async () => {
    const most = await mostWhile(async () => {
      await show(three);
      await plays('one');
      for (const outcome of ['send', 'try']) {
        const page = answered.mock.calls.length;
        const pageDrawn = screen.getByTestId(`page ${page}`);
        await act(async () => pageDrawn.querySelector<HTMLElement>(`[data-testid="sort-${outcome}"]`)?.click());
        await settled();
        await plays(['two', 'three'][page]);
      }
    });
    expect(answered.mock.calls).toEqual([
      ['one', 'send'],
      ['two', 'try'],
    ]);
    expect(video('three').playing).toBe(true);
    expect(alive()).toHaveLength(1);
    expect(most).toBeLessThanOrEqual(2);
    expect(remember.mock.calls.map(([, clip]) => clip?.id)).toEqual(['one', 'two']);
  });

  it('takes no answer from the page that they are swiping away', async () => {
    await show(three);
    await list.dragsTo(1);
    await act(async () =>
      screen.getByTestId('page 0').querySelector<HTMLElement>('[data-testid="sort-send"]')?.click(),
    );
    expect(answered).not.toHaveBeenCalled();
    await act(async () =>
      screen.getByTestId('page 1').querySelector<HTMLElement>('[data-testid="sort-send"]')?.click(),
    );
    expect(answered).toHaveBeenCalledWith('two', 'send');
  });

  it('swipes to the next and the one before, and leaves with a pull down', async () => {
    await show(three);
    await plays('one');
    await list.dragsTo(1);
    await plays('two');
    expect(video('two').playing).toBe(true);
    await list.dragsTo(0);
    await plays('one');
    expect(alive()).toHaveLength(1);
    await press('Next video: watch-stage');
    await plays('two');
    finger.pullsDown(400);
    expect(calls.back).not.toHaveBeenCalled();
    await list.dragsTo(0);
    finger.pullsDown(400);
    expect(calls.back).toHaveBeenCalledOnce();
  });

  it('has Undo in the bar, and ✕ instead of ‹ for a single video', async () => {
    const shows = await show(three, { canUndo: true });
    await press('Undo');
    expect(calls.undo).toHaveBeenCalledOnce();
    expect(has('Back')).toBe(true);
    await shows({ isAlone: true });
    expect(has('Undo')).toBe(false);
    await press('Close');
    expect(calls.back).toHaveBeenCalledOnce();
  });

  it('takes no answer for a video that is gone, or while one is saved', async () => {
    const shows = await show([read('one', { missing: true })]);
    const offs = () => screen.getAllByTestId(/^sort-/).map((each) => (each as HTMLButtonElement).disabled);
    expect(offs()).toEqual([true, true]);
    await shows({ busy: true }, [read('one')]);
    expect(offs()).toEqual([true, true]);
    await shows({}, [read('one')]);
    expect(offs()).toEqual([false, false]);
  });

  it('says what went wrong over the video, where a toast would be behind it', async () => {
    native.said = [];
    await show(undefined, { error: 'That did not save.' });
    expect(screen.getByText('That did not save.')).toBeTruthy();
    expect(native.said).toEqual(['That did not save.']);
  });

  it('asks which climb with a tap on its name', async () => {
    await show([read('one', {}, { project: null })]);
    fireEvent.click(screen.getByTestId('review-choose-climb'));
    expect(calls.chooseFor).toHaveBeenCalledWith(['one']);
  });
});

describe('sorting: the menu', () => {
  it('only offers two clips when the verified movie can fit two seconds', async () => {
    phone.canSplit = true;
    const shows = await show([read('one', {}, { playbackMs: 1999 })]);
    expect(menuOf(0)).not.toContain('Find tries');
    await shows({}, [read('one', {}, { playbackMs: 2000 })]);
    expect(menuOf(0)).toContain('Find tries');
  });

  it('cuts a recording of several tries into parts, and only where the phone can', async () => {
    const findTurns = vi.fn();
    const shows = await show(undefined, { findTurns });
    expect(menuOf(0)).not.toContain('Find tries');
    phone.canSplit = true;
    await shows({ findTurns });
    await press('Find tries');
    expect(findTurns).toHaveBeenCalledOnce();
    await shows({ splitting: true });
    expect(screen.getByText('find tries')).toBeTruthy();
    expect(alive()).toHaveLength(0);
  });

  it('has the climb, leaving it for later, more videos and Remove, which says what stays', async () => {
    await show([read('one', { link: 'here' })]);
    expect(menuOf(0)).toEqual(['Change climb or log', 'Skip', 'Import more videos', 'Remove']);
    await press('Remove');
    expect(calls.remove).not.toHaveBeenCalled();
    expect(phone.alerts).toHaveLength(1);
    phone.alerts[0].yes();
    expect(calls.remove).toHaveBeenCalledOnce();
  });

  it('starts with the trim that a finish offers, and takes it back', async () => {
    const changeTrim = vi.fn();
    const shows = await show(undefined, offers(false, changeTrim));
    expect(menuOf(0)[0]).toBe('Use trim');
    await press('Use trim');
    await shows(offers(true, changeTrim));
    expect(menuOf(0)[0]).toBe('Undo trim');
    expect(changeTrim).toHaveBeenCalledOnce();
  });

  it('can look for the finish of a single video', async () => {
    const checkSingle = vi.fn();
    await show(undefined, { isAlone: true, checkSingle });
    await press(menuOf(0)[0] ?? '');
    expect(checkSingle).toHaveBeenCalledOnce();
  });
});

describe('sorting: a video that stays in their own photos', () => {
  const linked = read('one', { bytes: 1, link: 'here', version: 'first' });

  it('previews a trim and the original without asking Photos again', async () => {
    const { asked } = phoneLibrary;
    phoneLibrary.uri.mockReturnValue(null);
    const shows = await show([linked]);
    await act(async () => asked[0].opens('file:///photos/one.mp4'));
    await shows(offers(true));
    await plays('one');
    expect(video().currentTime).toBe(3);
    await shows({});
    await plays('one');
    expect(video().currentTime).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0].release).not.toHaveBeenCalled();
  });

  it('asks before it goes to iCloud, says how far that is and can be stopped', async () => {
    const { asked } = phoneLibrary;
    phoneLibrary.uri.mockReturnValue(null);
    await show([linked]);
    expect(asked[0].network).toBe(false);
    await act(async () => asked[0].fails('cloud'));
    native.said = [];
    await press('Get it now');
    expect(phone.asked).toEqual([]);
    expect(asked[1].network).toBe(true);
    act(() => asked[1].progress(0.1));
    act(() => asked[1].progress(0.5));
    expect(screen.getByText('Getting it from iCloud · 50%')).toBeTruthy();
    // Once, not every percentage.
    expect(native.said).toHaveLength(1);
    await press('Cancel');
    expect(asked[1].release).toHaveBeenCalled();
    expect(screen.getByText('This video is in iCloud.')).toBeTruthy();
    await press('Get it now');
    await act(async () => asked[2].fails('offline'));
    expect(native.said.at(-1)).toBe('This video is in iCloud. Connect to get it.');
    expect(screen.getByText('This video is in iCloud. Connect to get it.')).toBeTruthy();
  });

  it('does not use mobile data without a yes', async () => {
    const { asked } = phoneLibrary;
    phoneLibrary.uri.mockReturnValue(null);
    phone.network = { type: 'cellular', details: null };
    phone.answers = [false, true];
    await show([linked]);
    await act(async () => asked[0].fails('cloud'));
    await press('Get it now');
    expect(asked).toHaveLength(1);
    await press('Get it now');
    expect(asked[1].network).toBe(true);
  });

  it('opens it anew after an edit, and lets them point at one that is gone', async () => {
    const { asked } = phoneLibrary;
    phoneLibrary.uri.mockReturnValue(null);
    const shows = await show([linked]);
    await act(async () => asked[0].opens('file:///photos/one.mp4'));
    await shows({}, [read('one', { bytes: 1, link: 'here', version: 'second' })]);
    expect(asked[0].release).toHaveBeenCalled();
    await act(async () => asked[1].fails('gone'));
    expect(screen.getByText('This video is no longer on this phone.')).toBeTruthy();
    expect(menuOf(0)).toContain('Remove');
    phone.found = 'taken';
    await press('Pick it again');
    expect(screen.getByText(/That video belongs to another try/)).toBeTruthy();
    expect(asked).toHaveLength(2);
    phone.found = 'done';
    await press('Pick it again');
    expect(asked[2].id).toBe('one');
    cleanup();
    expect(asked[2].release).toHaveBeenCalled();
  });
});
