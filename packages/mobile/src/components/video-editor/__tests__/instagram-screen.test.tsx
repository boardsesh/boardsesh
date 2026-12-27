// @vitest-environment jsdom
//
// A video of the climber on its way to Instagram: how it opens, trim and crop, sharing, and what is kept of that.
import { add, button, choose, hasButton, inBar, ON_A_BOARD, onVideo, phone, says, tap } from './editor-harness';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawClipRequest } from '../../../lib/video-edit/draw-clip';
import type { CropViewProps } from '../../video-post/CropView';

const makes = async ({ edit: { trim } }: DrawClipRequest) => ({
  uri: 'cache/drawn.mp4',
  seconds: (trim.endMs - trim.startMs) / 1000,
});
const fresh = () => ({
  settings: {} as Record<string, unknown>,
  logbook: [] as unknown[],
  /** What the climb turns out to be, for a video that only has its name. */
  known: null as object | null,
  drawn: [] as DrawClipRequest[],
  draw: makes as (request: DrawClipRequest) => Promise<unknown>,
  hasInstagram: true,
  opened: [] as object[],
  tracked: [] as string[],
  reported: 0,
  copied: '',
});
const { app } = vi.hoisted(() => ({ app: {} as ReturnType<typeof fresh> }));
vi.mock('../../../settings', async () => {
  const { useState, useEffect } = await import('react');
  const heard = new Set<() => void>();
  return {
    setSetting: (key: string, value: unknown) => {
      app.settings[key] = value;
      heard.forEach((listener) => listener());
    },
    useSetting: (key: string) => {
      const [, draw] = useState(0);
      useEffect(() => {
        const listener = () => draw((count) => count + 1);
        heard.add(listener);
        return () => void heard.delete(listener);
      }, []);
      return [app.settings[key]];
    },
  };
});
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: app.logbook }) }));
vi.mock('../../video-player/use-video-climb', () => ({
  useVideoClimb: (_climb: object, _from: object, isAsked: boolean) => (isAsked ? app.known : null),
}));
vi.mock('../../../lib/analytics', () => ({ track: (name: string) => void app.tracked.push(name) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => void (app.reported += 1) }));
vi.mock('../../../lib/video-edit/exporter', () => ({
  canDrawOnVideo: () => true,
  canOpenVideo: () => true,
  cropTools: () => ({ canCrop: true }),
}));
vi.mock('../../../lib/video-edit/draw-clip', () => ({
  drawClip: (request: DrawClipRequest) => {
    app.drawn.push(request);
    return app.draw(request);
  },
}));
vi.mock('../use-sticker-sheet', () => ({
  useStickerSheet: () => ({ sheet: null, waitForStickers: async () => ({}) }),
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 100 } }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => app.hasInstagram,
  isReelVideoAvailable: async () => app.hasInstagram,
  openReelVideo: async (sent: object) => {
    app.opened.push(sent);
    return 'opened';
  },
}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: class VideoCutError extends Error {},
  isVideoCutAvailable: () => true,
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: async (words: string) => void (app.copied = words) }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('../../video-post/use-post-preview', () => ({
  usePostPreview: () => ({
    player: {},
    isReady: true,
    hasFailed: false,
    isPlaying: false,
    playhead: { value: 0, get: () => 0 },
    toggle: () => {},
    showAt: () => {},
    showCard: () => {},
    pause: () => {},
  }),
}));
vi.mock('../../video-post/PostVideo', () => ({ VideoNotice: () => null }));
vi.mock('../../video-post/PlayerStills', () => ({ PlayerStills: () => null }));
vi.mock('../../video-post/use-reel-link-sheet', () => ({
  useReelLinkSheet: () => ({ open: () => {}, sheet: null, isAdded: false }),
}));
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (on: boolean) => void;
  }) => <button role="switch" aria-label={label} aria-checked={value} onClick={() => onValueChange(!value)} />,
}));
// Dragging and zooming have tests of their own.
vi.mock('../../video-post/CropView', () => ({
  CropView: ({ title, tools, first, onMoved, onCancel, onDone }: CropViewProps) => (
    <section aria-label={title}>
      {tools}
      <button onClick={onMoved}>Drag</button>
      <button onClick={onCancel}>Back</button>
      <button onClick={() => onDone(first)}>Done</button>
      <button onClick={() => onDone({ ...first, focusX: 0.1 })}>Done further left</button>
      <button onClick={() => onDone({ fit: 'fill', focusX: 0.5, focusY: 0.5 })}>Done with all of it</button>
    </section>
  ),
}));

import { defaultEdit, stickersOf } from '@boardsesh/video-edit';
import { native, pressBack } from '../../video-post/__tests__/fake-native';
import InstagramScreen from '../InstagramScreen';
import type { InstagramSource } from '../instagram-source';

const CLIP_MS = 20_000;
const kept = vi.fn();
const openedThere = vi.fn();
const closed = vi.fn();
const target = { ...ON_A_BOARD, caption: 'Floats Your Boat V3' };
const source: InstagramSource = {
  target,
  uri: 'picked.mov',
  width: 1080,
  height: 1920,
  clipMs: CLIP_MS,
  bytes: 100,
  edit: { ...defaultEdit(CLIP_MS), trim: { startMs: 2_000, endMs: 12_000 }, muted: true },
  isLent: false,
  isSend: true,
  isPosted: true,
  onTrimCrop: kept,
  onOpened: openedThere,
  release: () => {},
};
const send = (tries: number) => ({
  climb_uuid: 'abc',
  angle: 40,
  is_ascent: true,
  tries,
  climbed_at: '2026-12-01T10:00:00Z',
});
const settled = () => act(async () => {});
async function open(changes: Partial<InstagramSource> = {}) {
  const page = () => <InstagramScreen source={{ ...source, ...changes }} generation={1} onClose={closed} />;
  const view = render(page());
  await settled();
  return { again: () => act(async () => view.rerender(page())) };
}
const share = async () => {
  await inBar('trailing');
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
};
/** What went into the copy the last time. */
const made = () => {
  const { edit } = app.drawn.at(-1) ?? { edit: null };
  return edit && { ...edit, layers: stickersOf(edit).map(({ kind }) => kind) };
};
const sticker = (words: string) => onVideo().queryByText(words) !== null;

beforeEach(() => {
  Object.assign(app, fresh());
  for (const spy of [kept, openedThere, closed]) {
    spy.mockClear();
  }
});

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
    const whole = screen.getByRole('switch', { name: 'Show the whole clip' });
    expect(whole.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(whole);
    await tap('Done');
    await share();
    expect(made()?.layout?.fit).toBe('fit');
  });

  it('says nothing about that for one that fills the frame by itself', async () => {
    await open();
    await trim();
    expect(screen.queryByRole('switch', { name: 'Show the whole clip' })).toBeNull();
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
    await share();
    expect(screen.queryByTestId('editor-stage')).toBeNull();
    await tap('Copy caption');
    expect(app.copied).toBe('Floats Your Boat V3');
    expect(hasButton('Add the reel to the climb') || says(/reel link/i)).toBe(true);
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
