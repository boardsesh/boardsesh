// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileOf, has, known, openingsOf, openPlayer, releases, starts, startLibrary } from './attempt-harness';
import { app } from './fake-app';
import { library } from './fake-library';
import { press, settled } from './watching';

import type { VideoLayout } from '@boardsesh/video-edit';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import { LibraryItem } from '../../../lib/attempts/link-version';
import type { Attempt } from '../../../lib/attempts/types';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import { styleOf } from '../../video-post/__tests__/fake-native';

// Trim and crop of a private attempt, opened from its page in the player.

const LEFT: VideoLayout = { fit: 'fill', focusX: 0.2, focusY: 0.5 };
const ALL: VideoLayout = { fit: 'fit', focusX: 0.5, focusY: 0.5 };
const SIDEWAYS = { width: 1920, height: 1080 };

const edit = async () => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Trim and crop' }).at(-1) ?? document.body);
  await settled();
  await settled();
};
const editor = () => screen.queryByTestId('editor');
const save = async () => {
  press('Save');
  await settled();
  await settled();
};
const opens = async (attempt: Attempt) => {
  const view = await openPlayer([attempt]);
  await starts(attempt.id);
  await edit();
  return view;
};

beforeEach(startLibrary);
afterEach(cleanup);

describe('what is saved', () => {
  it('is the trim, with the picture in its middle', async () => {
    await opens(has('one', { startMs: 2_000, endMs: 28_000 }));
    expect(editor()?.textContent).toContain('2000 to 28000');
    library.trim = { startMs: 12_000, endMs: 20_000 };
    await save();
    expect(library.updated).toStrictEqual([['one', { startMs: 12_000, endMs: 20_000, coverMs: 16_000 }]]);
    expect(editor()).toBeNull();
  });

  it('is the crop, and it starts from all of the video', async () => {
    await opens(has('one', SIDEWAYS));
    expect(editor()?.dataset).toMatchObject({ fit: 'fit', bars: 'true' });
    library.layout = LEFT;
    await save();
    expect(library.updated).toStrictEqual([['one', { crop: { focusX: 0.2, focusY: 0.5 } }]]);
  });

  it.each([
    ['1080p goes a little closer', SIDEWAYS, 1.125],
    ['4K goes as close as it gets', { width: 3840, height: 2160 }, 2],
    ['720p doesn’t', { width: 1280, height: 720 }, 1],
  ])('zooms no further than the cutter does: %s', async (_which, size, most) => {
    await opens(has('one', size));
    expect(Number(editor()?.dataset.mostZoom)).toBeCloseTo(most);
  });

  it('takes the crop off when they go back to the whole clip', async () => {
    await opens(has('one', { ...SIDEWAYS, crop: { focusX: 0.2, focusY: 0.5 } }));
    expect(editor()?.dataset.fit).toBe('fill');
    library.layout = ALL;
    await save();
    // `toEqual` takes a key without a value for no key at all, and then the old crop would stay.
    expect(library.updated).toStrictEqual([['one', { crop: undefined }]]);
  });

  it('is nothing when nothing changed, also when the crop there is goes closer than the cutter does', async () => {
    await opens(has('one', { ...SIDEWAYS, crop: { focusX: 0.2, focusY: 0.5, zoom: 1.5 } }));
    await save();
    expect([library.updated, editor()]).toEqual([[], null]);
  });

  it('stays in the editor when it can’t be saved, and says so', async () => {
    await opens(has('one'));
    library.trim = { startMs: 12_000, endMs: 20_000 };
    library.update = async () => Promise.reject(new Error('disk full'));
    await save();
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t save');
    library.update = null;
    await save();
    expect([library.updated.length, editor()]).toEqual([1, null]);
  });
});

describe('the crop in the player', () => {
  it('shows only the part they picked, in an upright frame', async () => {
    await openPlayer([has('one', { ...SIDEWAYS, crop: { focusX: 0, focusY: 0.5 } })]);
    await starts('one');
    const footage = styleOf(screen.getByTestId('cropped-footage')) as Record<string, number>;
    const frame = styleOf(screen.getByTestId('cropped-footage').parentElement!) as Record<string, number>;
    expect(frame.width / frame.height).toBeCloseTo(9 / 16, 2);
    // As high as the frame, and all that sticks out is on the right.
    expect([footage.left, footage.height]).toEqual([0, expect.closeTo(frame.height, 3)]);
    expect(footage.width).toBeGreaterThan(frame.width);
  });

  it('shows all of one without a crop', async () => {
    await openPlayer([has('one', SIDEWAYS)]);
    await starts('one');
    expect(screen.queryByTestId('cropped-footage')).toBeNull();
  });
});

describe('a video that they edit in their photos meanwhile', () => {
  const linked = (edited: boolean) =>
    has('one', { link: 'here', libraryItem: new LibraryItem('photo'), version: versionText({ edited }) });

  it('never gets the trim of the video from before', async () => {
    const view = await opens(linked(false));
    linked(true);
    // The list hears about it, and so does the page behind the editor.
    library.revision += 1;
    await view.again();
    library.trim = { startMs: 12_000, endMs: 20_000 };
    await save();
    expect(library.updated).toEqual([]);
    expect(screen.getByRole('alert').textContent).toBe('This video changed in your photos. Go back and open it again.');
    // Going back opens the video as it is now.
    press('Back to the player');
    await settled();
    expect([editor(), releases('one')]).toEqual([null, [1, 0]]);
  });

  it('nor when they changed it before they opened the editor', async () => {
    const view = await openPlayer([linked(false)]);
    await starts('one');
    linked(true);
    library.revision += 1;
    await view.again();
    await edit();
    library.trim = { startMs: 12_000, endMs: 20_000 };
    await save();
    expect(library.updated).toEqual([]);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('is saved when it stayed the same', async () => {
    await opens(linked(false));
    library.trim = { startMs: 12_000, endMs: 20_000 };
    await save();
    expect(library.updated).toHaveLength(1);
    // Once more in the same opening, on top of what was saved.
    await edit();
    expect(editor()?.textContent).toContain('12000 to 20000');
  });
});

it('keeps what they did when another screen comes over it, and stands still there', async () => {
  const view = await opens(has('one'));
  becomes(fileOf('one'), 'readyToPlay', 30);
  library.trim = { startMs: 12_000, endMs: 20_000 };
  library.update = async () => Promise.reject(new Error('not yet'));
  await save();
  const player = newest(fileOf('one'));
  app.focused = false;
  await view.again();
  expect(editor()?.textContent).toContain('12000 to 20000');
  expect([player.playing, player.released, releases('one')]).toEqual([false, false, [0]]);
  app.focused = true;
  await view.again();
  expect(editor()?.textContent).toContain('12000 to 20000');
  expect(openingsOf('one')).toHaveLength(1);
  library.update = null;
  await save();
  expect(library.updated).toHaveLength(1);
  expect(known.get('one')).toMatchObject({ startMs: 12_000, endMs: 20_000 });
  reports(fileOf('one'), 12);
});
