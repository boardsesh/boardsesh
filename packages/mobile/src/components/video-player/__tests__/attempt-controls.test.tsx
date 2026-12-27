// @vitest-environment jsdom
import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileOf, has, openPlayer, starts, startLibrary } from './attempt-harness';
import { finger } from './fake-gestures';
import { library } from './fake-library';
import { list } from './fake-list';
import { has as hasButton, pickSpeed, settled } from './watching';

import { setSetting } from '../../../settings';
import { newest } from '../../video-compare/__tests__/fake-video';
import { styleOf } from '../../video-post/__tests__/fake-native';

// A private attempt has the controls of every other video in the player.

const pill = () => styleOf(screen.getByTestId('attempt-pill')) as Record<string, number>;

beforeEach(() => {
  startLibrary();
  setSetting('videoDragHintSeen', true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the controls on a private attempt', () => {
  it('has the speeds and the study row, and the hint about dragging until they know', async () => {
    setSetting('videoDragHintSeen', false);
    await openPlayer([has('one')]);
    await starts('one');
    expect([hasButton('Speed'), hasButton('Forward one frame')]).toEqual([true, false]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    finger.taps();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect([hasButton('Forward one frame'), screen.queryByTestId('drag-hint') !== null]).toEqual([true, true]);
    pickSpeed('Quarter speed');
    finger.taps();
    expect(newest(fileOf('one')).playbackRate).toBe(0.25);
  });

  it('holds at the slow speed they picked on another video', async () => {
    await openPlayer([has('one'), has('two')]);
    await starts('one');
    pickSpeed('Quarter speed');
    await list.dragsTo(1);
    await settled();
    await starts('two');
    expect(newest(fileOf('two')).playbackRate).toBe(1);
    finger.holds();
    expect(newest(fileOf('two')).playbackRate).toBe(0.25);
    finger.letsGo();
  });

  it('has its own still behind it, also once it plays', async () => {
    const { links } = library.archive as unknown as { links: object };
    Object.assign(links, { stills: { get: async () => 'file:///one.jpg' } });
    await openPlayer([has('one', { link: 'here' })]);
    await starts('one');
    expect(newest(fileOf('one')).playing).toBe(true);
    expect(within(screen.getByTestId('page-backdrop')).getByTestId('behind')).toBeTruthy();
  });

  it('keeps "Not posted" clear of ✕, of the sound and ⋯, and of the words under a hold', async () => {
    await openPlayer([has('one')]);
    await starts('one');
    expect(pill()).toMatchObject({ left: 16 + 44 + 8, right: 16 + 2 * 44 + 2 * 8, height: 44 });
    expect(hasButton('Turn sound on')).toBe(true);
    // Longer words end in "…" and don't push it out of there.
    expect(styleOf(screen.getByTestId('attempt-pill').firstElementChild!).maxWidth).toBe('100%');
    finger.holds();
    const hold = styleOf(screen.getByTestId('hold-pill').parentElement!) as { top: number };
    expect(hold.top).toBeGreaterThanOrEqual(pill().top + pill().height);
    finger.letsGo();
  });
});
