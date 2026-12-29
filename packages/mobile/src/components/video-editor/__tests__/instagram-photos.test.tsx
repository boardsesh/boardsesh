// @vitest-environment jsdom

import { app, closed, kept, open, openedThere, share, target } from './instagram-screen-harness';
import { appGoes, native, pressBack } from '../../video-post/__tests__/fake-native';
import { button, hasButton, phone, says, tap } from './editor-harness';
import { act, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VideoCutError } from '../../../../modules/video-cut/src';

vi.mock('../../../lib/long-tasks/let-track-close', () => ({ TRACK_CLOSES_MS: 0, letTrackClose: async () => {} }));

async function firstSend() {
  const next = vi.fn();
  const isSame = vi.fn(async () => true);
  const view = await open({ isPosted: false, isLent: true, isSame }, { position: '1 of 2', onNext: next });
  expect(hasButton('Save to Photos')).toBe(false);
  await share();
  return { next, isSame, ...view };
}

describe('keeping the edited Reel when Instagram opens without the video', () => {
  it('saves the same cut and stickers only on request without advancing, posting or tracking again', async () => {
    const { next, isSame } = await firstSend();
    expect(app.saved).toEqual([]);
    expect(says(/Video missing in Instagram/)).toBe(true);
    expect(app.opened).toEqual([{ videoUri: 'cache/drawn.mp4', caption: target.caption }]);
    const checks = isSame.mock.calls.length;
    await tap('Save to Photos');
    expect(isSame).toHaveBeenCalledTimes(checks + 1);
    expect(app.saved).toEqual(['cache/drawn.mp4']);
    expect(button('Saved to Photos').disabled).toBe(true);
    expect(app.drawn).toHaveLength(1);
    expect(app.opened).toHaveLength(1);
    expect(openedThere).toHaveBeenCalledOnce();
    expect(kept).toHaveBeenCalledOnce();
    expect(app.tracked).toEqual(['Video Shared Out']);
    expect(app.reported).toBe(0);
    expect(next).not.toHaveBeenCalled();
    await tap('Copy caption');
    expect(app.copied).toBe(target.caption);
    await tap('Next video');
    expect(next).toHaveBeenCalledOnce();
  });

  it('does not offer a save on a build with no Photos writer', async () => {
    app.canSave = false;
    await firstSend();
    expect(hasButton('Save to Photos')).toBe(false);
    expect(says(/Video missing in Instagram/)).toBe(false);
    expect(hasButton('Open Instagram again')).toBe(true);
    app.copyBytes = null;
    app.sourceBytes = null;
    await tap('Open Instagram again');
    expect(button('Open Instagram again').disabled).toBe(true);
    expect(says(/reopen this video/)).toBe(true);
  });

  it('prevents two writes, reopening Instagram and leaving during the native save', async () => {
    const { next, again } = await firstSend();
    const pending = Promise.withResolvers<'saved'>();
    app.saveVideo = () => pending.promise;
    await act(async () => {
      const save = button('Save to Photos');
      fireEvent.click(save);
      fireEvent.click(save);
      fireEvent.click(button('Open Instagram again'));
    });
    expect(button('Save to Photos').disabled).toBe(true);
    expect(button('Open Instagram again').disabled).toBe(true);
    await tap('Next video');
    pressBack();
    expect(next).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    appGoes('inactive');
    phone.focused = false;
    await again();
    appGoes('active');
    phone.focused = true;
    await again();
    await tap('Save to Photos');
    expect(app.saved).toHaveLength(1);
    await act(async () => pending.resolve('saved'));
    await tap('Saved to Photos');
    expect(app.saved).toEqual(['cache/drawn.mp4']);
    expect(app.opened).toHaveLength(1);
    expect(button('Next video').disabled).toBe(false);
    await tap('Open Instagram again');
    expect(button('Saved to Photos').disabled).toBe(true);
  });

  it('keeps the current send and permits retry after permission denial or a failed save', async () => {
    const { next } = await firstSend();
    app.saveVideo = async () => 'denied';
    await tap('Save to Photos');
    expect(says(/can’t add to Photos/)).toBe(true);
    expect(hasButton('Open Settings')).toBe(true);
    app.saveVideo = async () => {
      throw new Error('unavailable');
    };
    await tap('Save to Photos');
    expect(says(/Nothing was saved/)).toBe(true);
    expect(hasButton('Open Settings')).toBe(false);
    app.saveVideo = async () => 'saved';
    await tap('Save to Photos');
    expect(hasButton('Saved to Photos')).toBe(true);
    expect(app.drawn).toHaveLength(1);
    expect(app.reported).toBe(0);
    expect(next).not.toHaveBeenCalled();
  });

  it('lets the climber make space and retry the same Reel without another export', async () => {
    const { next } = await firstSend();
    app.saveVideo = async () => {
      throw new VideoCutError('ERR_NO_SPACE', 'Disk full');
    };
    await tap('Save to Photos');
    expect(says(/Free up some space/)).toBe(true);
    expect(hasButton('Open Settings')).toBe(false);
    app.saveVideo = async () => 'saved';
    await tap('Save to Photos');
    expect(hasButton('Saved to Photos')).toBe(true);
    expect(app.saved).toEqual(['cache/drawn.mp4', 'cache/drawn.mp4']);
    expect(app.drawn).toHaveLength(1);
    expect(app.opened).toHaveLength(1);
    expect(next).not.toHaveBeenCalled();
  });

  it.each([null, 0, 99])('remakes an unavailable or damaged copy (%s bytes) only on reopening', async (size) => {
    await firstSend();
    app.copyBytes = size;
    await tap('Save to Photos');
    expect(says(/The copy is gone/)).toBe(true);
    app.copyBytes = 100;
    await tap('Save to Photos');
    expect(app.saved).toEqual([]);
    expect(app.drawn).toHaveLength(1);
    await tap('Open Instagram again');
    expect(app.drawn).toHaveLength(2);
    await tap('Save to Photos');
    expect(app.saved).toEqual(['cache/drawn.mp4']);
  });

  it('asks to reopen the source if both files have gone', async () => {
    await firstSend();
    app.sourceBytes = null;
    app.copyBytes = null;
    await tap('Save to Photos');
    expect(says(/reopen this video/)).toBe(true);
    expect(button('Open Instagram again').disabled).toBe(true);
    expect(app.saved).toEqual([]);
    expect(app.opened).toHaveLength(1);
  });

  it('replaces the retry hint if the source disappears before the next export', async () => {
    await firstSend();
    app.copyBytes = null;
    await tap('Save to Photos');
    expect(says(/The copy is gone/)).toBe(true);
    app.sourceBytes = null;
    await tap('Open Instagram again');
    expect(says(/The copy is gone/)).toBe(false);
    expect(says(/reopen this video/)).toBe(true);
    expect(button('Open Instagram again').disabled).toBe(true);
    expect(app.opened).toHaveLength(1);
  });

  it('rechecks the archive even after the Instagram app was opened', async () => {
    const { isSame, next } = await firstSend();
    isSame.mockResolvedValue(false);
    await tap('Save to Photos');
    expect(says(/reopen this video/)).toBe(true);
    expect(app.saved).toEqual([]);
    await tap('Next video');
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(['account', 'lock', 'blur'] as const)('stops at a change of %s during verification', async (change) => {
    const { isSame, again } = await firstSend();
    const check = Promise.withResolvers<boolean>();
    isSame.mockImplementation(() => check.promise);
    await tap('Save to Photos');
    if (change === 'account') {
      app.generation++;
    } else if (change === 'lock') {
      appGoes('background');
      appGoes('active');
    } else {
      phone.focused = false;
      await again();
    }
    await act(async () => check.resolve(true));
    expect(app.saved).toEqual([]);
    expect(hasButton('Saved to Photos')).toBe(false);
    expect(native.appIs).toBe('active');
  });
});
