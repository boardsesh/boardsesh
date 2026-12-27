// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { has, openPlayer, starts, startLibrary } from './attempt-harness';
import { library } from './fake-library';
import { plays, watch } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { styleOf } from '../../video-post/__tests__/fake-native';

// Session replay never sees a frame of a video, nor its still: one mask over all of it, as big as what it hides.

type Rect = { left: number; top: number; width: number; height: number };
const SIZE = ['position', 'left', 'top', 'width', 'height'] as const;
const sizeOf = (drawn: Element | null) =>
  Object.fromEntries(Object.entries(styleOf(drawn)).filter(([key]) => (SIZE as readonly string[]).includes(key)));
const mask = () => screen.getByTestId('masked');
/** Where the video is drawn, and the room it has of the page. */
const frame = () => screen.getByTestId('frames').parentElement;
const room = () => screen.getByTestId('watch-stage').parentElement;
const inMask = (testId: string) => mask().contains(screen.getByTestId(testId));

beforeEach(startLibrary);
afterEach(cleanup);

describe('a posted video', () => {
  it('is masked over the whole page where its still is behind it, the still included', async () => {
    await watch();
    await plays();
    expect(screen.getAllByTestId('masked')).toHaveLength(1);
    expect(['page-backdrop', 'behind', 'watch-stage', 'frames'].map(inMask)).toEqual([true, true, true, true]);
    // It fills the page. The room of the video is a part of it.
    expect(sizeOf(mask())).toEqual({});
    expect(sizeOf(room())).toMatchObject({ position: 'absolute', width: expect.any(Number) });
  });

  it('is masked over all of its room without a still behind it, and the video is inside that', async () => {
    await watch(shownRow(row({ posterUrl: null })));
    await plays();
    expect(screen.queryByTestId('page-backdrop')).toBeNull();
    expect(inMask('frames')).toBe(true);
    const hidden = sizeOf(mask()) as Rect;
    expect(hidden).toMatchObject({ position: 'absolute', width: expect.any(Number), height: expect.any(Number) });
    const { left, top, width, height } = sizeOf(frame()) as Rect;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(left + width).toBeLessThanOrEqual(hidden.width);
    expect(top + height).toBeLessThanOrEqual(hidden.height);
  });
});

it('masks a private attempt the same way, over the whole page with its still behind it', async () => {
  const { links } = library.archive as unknown as { links: object };
  Object.assign(links, { stills: { get: async () => 'file:///one.jpg' } });
  await openPlayer([has('one', { link: 'here' })]);
  await starts('one');
  expect(screen.getAllByTestId('masked')).toHaveLength(1);
  expect(['page-backdrop', 'behind', 'watch-stage', 'frames'].map(inMask)).toEqual([true, true, true, true]);
  expect(sizeOf(mask())).toEqual({});
});
