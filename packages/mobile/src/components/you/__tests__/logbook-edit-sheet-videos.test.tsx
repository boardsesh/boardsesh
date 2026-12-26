// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dialog, makeAscent, mutations, renderSheet } from './logbook-edit-sheet.fixture';

const { uuid } = makeAscent();
const settled = () => act(async () => {});
const pressDelete = () => fireEvent.click(screen.getByLabelText('mobile.tick.deleteRow'));
const deleted = () => mutations.deleteMutate.mock.calls.map(([what]) => what);

beforeEach(() => {
  mutations.deleteMutate.mockReset();
  Object.assign(dialog, { questions: [], refreshed: 0, videos: async () => new Map() });
});
afterEach(cleanup);

it('says that the video goes too, and takes it along', async () => {
  dialog.videos = async () => new Map([[uuid, 1]]);
  renderSheet();
  pressDelete();
  await settled();
  expect(dialog.questions.map(({ message }) => message)).toEqual([
    expect.stringMatching(/ mobile\.logbook\.deleteVideos$/),
  ]);
  expect(deleted()).toEqual([{ uuid, withVideos: true }]);
  mutations.deleteMutate.mock.calls[0][1].onSuccess();
  expect(dialog.refreshed).toBe(1);
});

it('asks what it always asked when nobody knows of a video, and takes none along', async () => {
  renderSheet();
  pressDelete();
  await settled();
  expect(dialog.questions[0].message).not.toContain('deleteVideos');
  expect(deleted()).toEqual([uuid]);
});

it('asks once for two taps while it finds out', async () => {
  let answer = (_counts: ReadonlyMap<string, number>) => {};
  dialog.videos = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  renderSheet();
  pressDelete();
  await settled();
  pressDelete();
  answer(new Map());
  await settled();
  expect([dialog.questions.length, deleted().length]).toEqual([1, 1]);
});
