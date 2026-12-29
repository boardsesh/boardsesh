// @vitest-environment jsdom

import { app, closed, kept, makes, open, openedThere, share, target } from './instagram-screen-harness';
import { appGoes } from '../../video-post/__tests__/fake-native';
import { add, button, hasButton, inBar, onVideo, phone, says, tap } from './editor-harness';
import { act } from '@testing-library/react';
import { defaultEdit } from '@boardsesh/video-edit';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/long-tasks/let-track-close', () => ({ TRACK_CLOSES_MS: 0, letTrackClose: async () => {} }));

const privateSend = { isPosted: false, isLent: true };
async function openFirst() {
  const onNext = vi.fn();
  await open(privateSend, { position: '1 of 3', onNext });
  return onNext;
}

async function finishCopyInBackground() {
  let finish = () => {};
  app.draw = async (request) => {
    await new Promise<void>((resolve) => (finish = resolve));
    return makes(request);
  };
  await share();
  appGoes('background');
  await act(async () => finish());
  app.draw = makes;
}

describe('sharing selected videos one at a time', () => {
  it('asks for a fresh preview and still offers Skip if the send changed while locked', async () => {
    const onNext = vi.fn();
    const isSame = vi.fn(async () => true);
    await open({ ...privateSend, isSame }, { position: '1 of 3', onNext });
    await finishCopyInBackground();
    isSame.mockResolvedValue(false);
    appGoes('active');
    await act(async () => {});
    expect(says(/reopen this video/i)).toBe(true);
    expect(app.opened).toEqual([]);
    expect(kept).not.toHaveBeenCalled();
    expect(openedThere).not.toHaveBeenCalled();
    await tap('Skip');
    expect(onNext).toHaveBeenCalledOnce();
  });

  it('leaves Next video available if a cached Reel no longer matches the preview', async () => {
    const onNext = vi.fn();
    const isSame = vi.fn(async () => true);
    await open({ ...privateSend, isSame }, { position: '1 of 3', onNext });
    await share();
    isSame.mockResolvedValue(false);
    await tap('Open Instagram again');
    expect(says(/reopen this video/i)).toBe(true);
    expect(app.opened).toHaveLength(1);
    expect(openedThere).toHaveBeenCalledOnce();
    await tap('Next video');
    expect(onNext).toHaveBeenCalledOnce();
  });

  it('requires a fresh Share if another page covered the editor while a Reel waited', async () => {
    const { again } = await open(privateSend, { position: '1 of 3', onNext: vi.fn() });
    await finishCopyInBackground();
    phone.focused = false;
    await again();
    appGoes('active');
    await act(async () => {});
    phone.focused = true;
    await again();
    expect(app.opened).toEqual([]);
    expect(openedThere).not.toHaveBeenCalled();
    expect(button('Share').disabled).toBe(false);
    await share();
    expect(app.opened).toHaveLength(1);
    expect(app.drawn).toHaveLength(2);
  });

  it('keeps the first Reel with its stickers until the climber returns, then waits for Next video', async () => {
    const next = await openFirst();
    await finishCopyInBackground();
    expect(app.opened).toEqual([]);
    expect(openedThere).not.toHaveBeenCalled();
    expect(hasButton('Next video')).toBe(false);
    appGoes('active');
    await act(async () => {});
    expect(app.opened).toEqual([{ videoUri: 'cache/drawn.mp4', caption: target.caption }]);
    expect(app.drawn).toHaveLength(1);
    expect(next).not.toHaveBeenCalled();
    await tap('Next video');
    expect(next).toHaveBeenCalledOnce();
  });

  it('explains the automatic cut, updates it after Done and Undo, and keeps it out of the Reel', async () => {
    const clipMs = 92_000;
    const savedTrim = { startMs: 20_000, endMs: clipMs };
    await open(
      { ...privateSend, savedTrim, clipMs, edit: defaultEdit(clipMs), checkFinishBeforePost: true },
      { position: '1 of 2', onNext: vi.fn() },
    );
    const first = 'This post skips 12 seconds at the start of your saved trim.';
    expect(says(first)).toBe(true);
    expect(says(/1 of 2 · Check the finish/)).toBe(true);
    expect(onVideo().queryByText(/saved trim/)).toBeNull();
    await tap('Trim and crop');
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    await tap('Done');
    expect(says('This post skips 12 seconds at the start and 0.1 seconds at the end of your saved trim.')).toBe(true);
    await tap('Undo');
    expect(says(first)).toBe(true);
    expect(app.opened).toHaveLength(0);
    await share();
    expect(app.drawn[0].edit.trim).toEqual({ startMs: 32_000, endMs: 92_000 });
    expect(app.drawn[0]).not.toHaveProperty('savedTrim');
    expect(app.opened).toHaveLength(1);
    expect(app.opened[0]).not.toHaveProperty('savedTrim');
    expect(says(/saved trim/)).toBe(false);
    await tap('Copy caption');
    expect(app.copied).toBe(target.caption);
  });

  it('flags footage brought back from outside a shorter private clip', async () => {
    await open({ ...privateSend, savedTrim: { startMs: 2_000, endMs: 12_000 } });
    expect(says(/saved trim/)).toBe(false);
    await tap('Trim and crop');
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds later');
    await tap('Done');
    expect(says('This post includes parts outside your saved trim.')).toBe(true);
    await tap('Undo');
    expect(says(/saved trim/)).toBe(false);
    expect(kept).not.toHaveBeenCalled();
  });

  it('keeps the finish reminder beside the preview and out of the handoff', async () => {
    const onNext = vi.fn();
    await open({ ...privateSend, checkFinishBeforePost: true }, { position: '1 of 2', onNext });
    expect(says(/1 of 2 · Check the finish/)).toBe(true);
    expect(app.opened).toEqual([]);
    await share();
    expect(app.opened).toHaveLength(1);
    expect(app.opened[0]).not.toHaveProperty('checkFinishBeforePost');
    expect(says(/Check the finish/)).toBe(false);
    expect(hasButton('Next video')).toBe(true);
  });

  it('requires a ready preview and a fresh tap after advancing', async () => {
    const sequence = { position: '2 of 3', isAdvancing: true };
    const { again } = await open(privateSend, sequence);
    expect(button('Share').disabled).toBe(true);
    await tap('Share');
    sequence.isAdvancing = false;
    app.isReady = false;
    await again();
    expect(button('Share').disabled).toBe(true);
    await tap('Share');
    app.isReady = true;
    app.hasFailed = true;
    await again();
    expect(button('Share').disabled).toBe(true);
    await tap('Share');
    expect(app.opened).toHaveLength(0);
    app.hasFailed = false;
    await again();
    await tap('Share');
    expect(app.opened).toHaveLength(1);
  });

  it('shows the position and skips a clean video without sharing or leaving', async () => {
    const next = await openFirst();
    expect(says(/1 of 3/)).toBe(true);
    expect(hasButton('Next video')).toBe(false);
    await tap('Skip');
    expect(next).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    expect(phone.questions).toEqual([]);
    expect(app.drawn).toEqual([]);
    expect(app.opened).toEqual([]);
    expect(openedThere).not.toHaveBeenCalled();
  });

  it('keeps the edits when they decline to discard them and skips only after confirmation', async () => {
    const next = await openFirst();
    await add('Flash');
    await tap('Skip');
    expect(phone.questions).toEqual(['Discard your edits?']);
    expect(next).not.toHaveBeenCalled();
    expect(onVideo().getByText('Flash')).toBeTruthy();
    phone.discards = true;
    await tap('Skip');
    expect(next).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    expect(kept).not.toHaveBeenCalled();
    expect(app.opened).toEqual([]);
  });

  it('closes the series from Cancel after a declined Skip', async () => {
    const next = await openFirst();
    await add('Flash');
    await tap('Skip');
    phone.discards = true;
    await inBar('leading');
    expect(phone.questions).toEqual(['Discard your edits?', 'Discard your edits?']);
    expect(next).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('blocks Skip and a second Share until Instagram opens, then waits for Next video', async () => {
    const handoff = Promise.withResolvers<'opened'>();
    app.handoff = () => handoff.promise;
    const next = await openFirst();
    await share();
    expect(app.opened).toHaveLength(1);
    expect(hasButton('Skip')).toBe(false);
    expect(button('Share').disabled).toBe(true);
    await tap('Share');
    expect(app.opened).toHaveLength(1);
    expect(openedThere).not.toHaveBeenCalled();
    expect(hasButton('Next video')).toBe(false);
    expect(next).not.toHaveBeenCalled();

    await act(async () => handoff.resolve('opened'));
    expect(openedThere).toHaveBeenCalledTimes(1);
    expect(says(/1 of 3/)).toBe(true);
    expect(hasButton('Skip')).toBe(false);
    await tap('Copy caption');
    expect(app.copied).toBe(target.caption);
    expect(app.tracked).toEqual(['Video Shared Out']);
    expect(next).not.toHaveBeenCalled();
    await tap('Next video');
    expect(next).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    expect(app.opened).toHaveLength(1);
  });

  it('stays on the current caption while opening Instagram again', async () => {
    const next = await openFirst();
    await share();
    const handoff = Promise.withResolvers<'opened'>();
    app.handoff = () => handoff.promise;
    await tap('Open Instagram again');
    expect(app.opened).toHaveLength(2);
    expect(button('Next video').disabled).toBe(true);
    await tap('Next video');
    expect(next).not.toHaveBeenCalled();
    await act(async () => handoff.resolve('opened'));
    expect(next).not.toHaveBeenCalled();
    await tap('Next video');
    expect(next).toHaveBeenCalledTimes(1);
    expect(app.opened).toHaveLength(2);
  });

  it('lets them skip after an unsuccessful handoff without marking the video shared', async () => {
    app.handoff = async () => 'unavailable';
    const next = await openFirst();
    await share();
    expect(app.opened).toHaveLength(1);
    expect(openedThere).not.toHaveBeenCalled();
    expect(hasButton('Next video')).toBe(false);
    await tap('Skip');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('allows closing from the caption instead of continuing', async () => {
    const next = await openFirst();
    await share();
    await inBar('leading');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });

  it('shows the final position with no further Skip or Next video', async () => {
    await open(privateSend, { position: '3 of 3' });
    expect(says(/3 of 3/)).toBe(true);
    expect(hasButton('Skip')).toBe(false);
    await share();
    expect(says(/3 of 3/)).toBe(true);
    expect(hasButton('Copy caption')).toBe(true);
    expect(hasButton('Next video')).toBe(false);
    await inBar('leading');
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
