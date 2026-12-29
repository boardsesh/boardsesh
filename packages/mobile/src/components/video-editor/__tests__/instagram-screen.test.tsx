// @vitest-environment jsdom
//
// A video of the climber on its way to Instagram: how it opens, trim and crop, sharing, and what is kept of that.
import { app, closed, kept, makes, open, openedThere, share, source, target } from './instagram-screen-harness';
import { add, button, choose, hasButton, inBar, onVideo, phone, says, tap } from './editor-harness';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { stickersOf } from '@boardsesh/video-edit';
import { native, pressBack } from '../../video-post/__tests__/fake-native';

vi.mock('../../../lib/long-tasks/let-track-close', () => ({ TRACK_CLOSES_MS: 0, letTrackClose: async () => {} }));

const send = (tries: number) => ({
  climb_uuid: 'abc',
  angle: 40,
  is_ascent: true,
  tries,
  climbed_at: '2026-12-01T10:00:00Z',
});
/** What went into the copy the last time. */
const made = () => {
  const { edit } = app.drawn.at(-1) ?? { edit: null };
  return edit && { ...edit, layers: stickersOf(edit).map(({ kind }) => kind) };
};
const sticker = (words: string) => onVideo().queryByText(words) !== null;

describe('the video as it opens', () => {
  it('has the board on it the first time, and is ready to go', async () => {
    await open();
    expect(onVideo().queryByTestId('board-art')).toBeTruthy();
    await share();
    expect(made()).toMatchObject({ layers: ['board'], trim: { startMs: 2_000, endMs: 12_000 }, muted: true });
    expect(app.opened).toEqual([{ videoUri: 'cache/drawn.mp4', caption: 'Floats Your Boat V3' }]);
    expect(openedThere).toHaveBeenCalledTimes(1);
  });

  it('names the climb where there is no board to draw, as on a Spraywall', async () => {
    await open({ target: { ...target, sticker: null } });
    expect([onVideo().queryByTestId('board-art'), sticker('V3 · 40°')]).toEqual([null, true]);
  });

  it.each([
    ['attempts', 4, 'Sent in 4'],
    ['flash', 1, 'Flash'],
    ['send', 3, 'Send'],
    // Not true for this one, so it says which climb it is.
    ['flash', 3, 'V3 · 40°'],
    ['attempts', 1, 'V3 · 40°'],
  ])('has %s again when that was the last one, after %s tries: %s', async (last, tries, words) => {
    app.settings.videoLastSticker = last;
    app.logbook = [send(tries)];
    await open();
    expect(sticker(words)).toBe(true);
  });

  it('never calls an attempt a send, whatever the logbook has', async () => {
    app.settings.videoLastSticker = 'send';
    app.logbook = [send(3)];
    await open({ isSend: false, isPosted: false });
    expect([sticker('Send'), sticker('V3 · 40°')]).toEqual([false, true]);
    await tap('Add');
    expect(says('Sent in…')).toBe(true);
  });

  it('has nothing on it after a video without stickers', async () => {
    app.settings.videoLastSticker = 'none';
    await open();
    expect(screen.queryByTestId('sticker-first')).toBeNull();
  });

  /** What the archive knows about the climb of a private video: its name and where it is. */
  const bare = { ...target, frames: undefined, sticker: null, isHidden: false };
  const known = {
    climb: { uuid: 'abc', name: 'Floats Your Boat', difficulty: '6a/V3', frames: 'p1r12' },
    board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 },
  };

  it('gets its board once the climb is known', async () => {
    const { again } = await open({ target: bare });
    expect([sticker('V3 · 40°'), onVideo().queryByTestId('board-art')]).toEqual([true, null]);
    app.known = known;
    await again();
    expect(onVideo().queryByTestId('board-art')).toBeTruthy();
    // It came by itself, so there is nothing to take back.
    expect(hasButton('Undo')).toBe(false);
  });

  it('keeps the sticker it had while the copy is being made, and gets the board after that', async () => {
    const { again } = await open({ target: bare });
    const drawing = Promise.withResolvers<unknown>();
    app.draw = () => drawing.promise;
    await share();
    app.known = known;
    await again();
    // The copy is being made from the picture of this one.
    expect([sticker('V3 · 40°'), onVideo().queryByTestId('board-art')]).toEqual([true, null]);
    await act(async () => drawing.reject(new Error('no')));
    expect(onVideo().queryByTestId('board-art')).toBeTruthy();
  });

  it('keeps what they did when the climb comes in after that', async () => {
    const { again } = await open({ target: bare });
    await add('💪');
    app.known = known;
    await again();
    await share();
    expect(made()?.layers).toEqual(['nameGrade', 'emoji']);
  });
});

describe('what it remembers', () => {
  it('is the sticker they shared with, and not one they only tried', async () => {
    await open();
    await choose('first');
    await tap('Remove');
    await add('Flash');
    expect(app.settings.videoLastSticker).toBeUndefined();
    await share();
    expect(app.settings.videoLastSticker).toBe('flash');
  });

  it.each([
    ['a Spraywall', { target: { ...target, sticker: null } }, undefined],
    ['an attempt', { isSend: false, isPosted: false }, 'send'],
  ])('is not the name and grade that %s opens with by itself', async (_what, changes, last) => {
    app.settings.videoLastSticker = last;
    app.logbook = [send(3)];
    await open(changes);
    expect(sticker('V3 · 40°')).toBe(true);
    await share();
    expect([app.opened.length, app.settings.videoLastSticker]).toEqual([1, last]);
  });

  it('leaves the last one alone for words or an emoji', async () => {
    app.settings.videoLastSticker = 'none';
    await open();
    await add('💪');
    await share();
    expect(app.settings.videoLastSticker).toBe('none');
  });
});

describe('the reminder about the people in it', () => {
  const reminder = /recogni[sz]e/;
  it('is there for the first share only', async () => {
    await open();
    expect(says(reminder)).toBe(true);
    await share();
    expect(app.settings.videoSharedToInstagram).toBe(true);
  });

  it('is gone after that', async () => {
    app.settings.videoSharedToInstagram = true;
    await open();
    expect(says(reminder)).toBe(false);
  });
});

describe('leaving', () => {
  it('asks nothing when nothing changed, or changed back', async () => {
    await open();
    await add('Flash');
    await tap('Undo');
    await inBar('leading');
    expect([closed.mock.calls.length, phone.questions]).toEqual([1, []]);
  });

  it('asks before it throws changes away', async () => {
    await open();
    await add('Flash');
    await inBar('leading');
    expect([closed.mock.calls.length, phone.questions]).toEqual([0, ['Discard your edits?']]);
    expect(sticker('Flash')).toBe(true);
    phone.discards = true;
    await inBar('leading');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(kept).not.toHaveBeenCalled();
  });

  it('does the same with Android’s Back', async () => {
    native.os = 'android';
    await open();
    await add('Flash');
    await act(async () => pressBack());
    expect([closed.mock.calls.length, phone.questions]).toEqual([0, ['Discard your edits?']]);
    phone.discards = true;
    await act(async () => pressBack());
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('Trim and crop', () => {
  const trim = () => tap('Trim and crop');
  const isTrimming = () => screen.queryByRole('region', { name: 'Trim and crop' }) !== null;

  it('has the sound, the length and the part that shows, and Done puts them on the copy', async () => {
    await open();
    await trim();
    fireEvent.click(screen.getByRole('switch', { name: 'Sound' }));
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    await tap('Done further left');
    expect(isTrimming()).toBe(false);
    await share();
    expect(made()).toMatchObject({ trim: { startMs: 2_000, endMs: 11_900 }, muted: false });
  });

  it('is one thing to take back', async () => {
    await open();
    expect(hasButton('Undo')).toBe(false);
    await trim();
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    await tap('Done');
    await tap('Undo');
    expect(hasButton('Undo')).toBe(false);
    await share();
    expect(made()?.trim).toEqual({ startMs: 2_000, endMs: 12_000 });
  });

  it('shows the whole clip, with bars, for a video that is not upright', async () => {
    await open({ width: 1920, height: 1080 });
    await trim();
    const whole = screen.getByRole('switch', { name: 'Show the whole video' });
    expect(whole.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(whole);
    await tap('Done');
    await share();
    expect(made()?.layout?.fit).toBe('fit');
  });

  it('says nothing about that for one that fills the frame by itself', async () => {
    await open();
    await trim();
    expect(screen.queryByRole('switch', { name: 'Show the whole video' })).toBeNull();
  });

  it('asks before it throws a change away, and then only leaves this page', async () => {
    native.os = 'android';
    await open();
    await trim();
    await tap('Drag');
    await act(async () => pressBack());
    expect([isTrimming(), phone.questions]).toEqual([true, ['Discard your edits?']]);
    phone.discards = true;
    await tap('Back');
    expect([isTrimming(), closed.mock.calls.length, hasButton('Undo')]).toEqual([false, 0, false]);
  });

  it('goes back without a question when nothing changed', async () => {
    await open();
    await trim();
    await tap('Back');
    expect([isTrimming(), phone.questions]).toEqual([false, []]);
  });

  it('is kept for the next time once Instagram has it, and only what changed', async () => {
    await open();
    await trim();
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    await tap('Done');
    expect(kept).not.toHaveBeenCalled();
    await share();
    expect(kept.mock.calls).toStrictEqual([[{ trim: { startMs: 2_000, endMs: 11_900 } }]]);
  });

  it('says so when all of the video shows again, so an old crop doesn’t come back', async () => {
    const layout = { focusX: 0.2, focusY: 0.5, zoom: 1.5, fit: 'fill' as const };
    await open({ edit: { ...source.edit, layout } });
    await trim();
    await tap('Done with all of it');
    await share();
    expect(made()?.layout).toBeUndefined();
    expect(kept.mock.calls).toStrictEqual([[{ layout: null }]]);
  });
});

describe('sharing', () => {
  it('says why it can’t, and Share does nothing', async () => {
    app.hasInstagram = false;
    await open();
    expect(button('Share').disabled).toBe(true);
  });

  it('says what went wrong, keeps everything, and goes with the next tap', async () => {
    app.draw = () => Promise.reject(new Error('no'));
    await open();
    await add('Flash');
    await share();
    expect(app.opened).toEqual([]);
    expect(screen.getByText(/didn’t|couldn’t/i)).toBeTruthy();
    app.draw = makes;
    await share();
    expect([app.opened.length, made()?.layers]).toEqual([1, ['flash', 'board']]);
  });

  it('has the caption and Instagram once more when they are back', async () => {
    await open();
    expect(hasButton('Skip')).toBe(false);
    await share();
    expect(screen.queryByTestId('editor-stage')).toBeNull();
    expect(hasButton('Next video')).toBe(false);
    await tap('Copy caption');
    expect(app.copied).toBe('Floats Your Boat V3');
    expect(says(/reel link/i)).toBe(false);
    await inBar('leading');
    expect([closed.mock.calls.length, phone.questions]).toEqual([1, []]);
  });
});

describe('a video that is not on Boardsesh', () => {
  it('is counted only as shared, and only once it got there', async () => {
    app.draw = () => Promise.reject(new Error('no'));
    await open({ isPosted: false, isLent: true });
    await share();
    expect([app.tracked, app.reported]).toEqual([[], 0]);
    app.draw = makes;
    await share();
    await tap('Copy caption');
    expect([app.opened.length, app.tracked, app.reported]).toEqual([1, ['Video Shared Out'], 0]);
    // There is no video of theirs on the climb to put a reel beside.
    expect(says(/reel link/i)).toBe(false);
  });

  it('is, once it is posted', async () => {
    await open();
    await share();
    expect(app.tracked).toEqual(['Video Shared Out', 'Beta Instagram Opened']);
  });
});
