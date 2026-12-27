// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileOf, has, openPlayer, releases, starts, startLibrary } from './attempt-harness';
import { app } from './fake-app';
import { library } from './fake-library';
import { has as hasButton, press, settled } from './watching';

import { newest } from '../../video-compare/__tests__/fake-video';
import { native } from '../../video-post/__tests__/fake-native';

// What the ⋯ of a private attempt does, and that every tap that does nothing is answered.

const NOT_OPENED = 'Couldn’t open this video. Check your connection and try again.';
const SIDEWAYS = { width: 1920, height: 1080 };

beforeEach(startLibrary);
afterEach(cleanup);

describe('marking it', () => {
  it('makes an attempt a send and back, while the video plays on', async () => {
    await openPlayer([has('one', { outcome: 'try' })]);
    await starts('one');
    expect(hasButton('Post')).toBe(false);
    press('Mark as send');
    await settled();
    expect([library.updated, native.said.at(-1)]).toEqual([[['one', { outcome: 'send' }]], 'Send']);
    // A send can be posted, right away.
    expect(hasButton('Post')).toBe(true);
    press('Mark as attempt');
    await settled();
    expect(library.updated.at(-1)).toEqual(['one', { outcome: 'try' }]);
    expect(hasButton('Post')).toBe(false);
    expect([newest(fileOf('one')).playing, releases('one')]).toEqual([true, [0]]);
  });

  it('says so when it was not saved, and it is what it was', async () => {
    library.update = async () => Promise.reject(new Error('disk full'));
    await openPlayer([has('one')]);
    press('Mark as send');
    await settled();
    expect(app.told).toEqual([expect.stringContaining('Couldn’t save')]);
    expect(hasButton('Mark as send')).toBe(true);
  });
});

describe('Share to Instagram', () => {
  it.each(['try', 'send'] as const)('opens for a %s, also for one who can’t post', async (outcome) => {
    app.canPost = false;
    await openPlayer([has('one', { outcome })]);
    await starts('one');
    press('Share to Instagram');
    await settled();
    expect(library.shared).toEqual(['one']);
  });

  it('is not there in a build that can’t draw on a video', async () => {
    library.canCrop = false;
    await openPlayer([has('one')]);
    expect(hasButton('Share to Instagram')).toBe(false);
  });

  it('answers every tap that fails, and one after a Post that failed too', async () => {
    library.download = async () => Promise.reject(new Error('offline'));
    await openPlayer([has('one', { outcome: 'send' })]);
    await starts('one');
    press('Post');
    await settled();
    press('Share to Instagram');
    await settled();
    press('Share to Instagram');
    await settled();
    expect(app.told).toEqual([NOT_OPENED, NOT_OPENED, NOT_OPENED]);
    expect(library.shared).toEqual([]);
  });
});

describe('Post', () => {
  it('answers every tap on a build that can’t crop, in the same words', async () => {
    library.canCrop = false;
    await openPlayer([has('one', { ...SIDEWAYS, outcome: 'send' })]);
    await starts('one');
    press('Post');
    await settled();
    press('Post');
    await settled();
    expect(app.told).toHaveLength(2);
    expect(app.told[1]).toBe(app.told[0]);
    expect(library.reviewed).toEqual([]);
  });

  it('never turns down a shape on a phone that can crop', async () => {
    await openPlayer([has('one', { ...SIDEWAYS, outcome: 'send' })]);
    await starts('one');
    press('Post');
    await act(async () => {});
    expect([app.told, library.reviewed]).toEqual([[], [{ id: 'one', uri: 'file:///one.mp4' }]]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
