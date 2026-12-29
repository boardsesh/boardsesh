// @vitest-environment jsdom
// The copy for Instagram as a long-running task. Without the `long-tasks` flag it is in instagram-screen.test.tsx.
import { app, closed, open, share } from './instagram-screen-harness';
import { add, hasButton, inBar, onVideo, says } from './editor-harness';
import { act, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { longTasks } from '../../../lib/long-tasks/registry';
import { native, pressBack } from '../../video-post/__tests__/fake-native';

const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));

type Drawn = Awaited<ReturnType<typeof app.draw>>;
const start = async () => {
  const drawing = Promise.withResolvers<Drawn>();
  app.draw = () => drawing.promise;
  await open();
  await share();
  return drawing;
};
const row = () => longTasks.ids().map((id) => longTasks.get(id))[0];
const tell = (fraction: number) => act(() => app.drawn.at(-1)?.onProgress?.(fraction));

beforeEach(() => {
  flag.isOn = true;
  native.said.length = 0;
  longTasks.setOwner('alex');
});

it('stays in the editor with the flag off, and has no row', async () => {
  flag.isOn = false;
  await start();
  expect(screen.queryByTestId('reel-making')).toBeTruthy();
  expect(longTasks.ids()).toEqual([]);
});

it('is a page with the video on it, one number, the sentence, and Cancel as the only way out', async () => {
  await start();
  tell(0.42);
  expect(screen.queryByTestId('reel-making')).toBeNull();
  expect(says('Making your Instagram video')).toBe(true);
  await vi.waitFor(() => expect(says('42%')).toBe(true));
  expect(document.body.textContent?.match(/\d+ ?%/g)).toEqual(['42%']);
  expect(says('Keep Boardsesh open until this finishes.')).toBe(true);
  // The copy as it will be, masked, and nothing on it can be touched.
  expect(onVideo().queryByTestId('board-art')).toBeTruthy();
  expect(screen.getAllByTestId('masked').length).toBeGreaterThan(0);
  expect(hasButton('Add')).toBe(false);
  expect(screen.queryByTestId('stage-progress')).toBeNull();
  expect(screen.queryByTestId('sheet-top-bar-trailing')).toBeNull();
  expect(row()).toMatchObject({ kind: 'reel-export', owner: 'alex', state: { is: 'running' } });
});

it.each(['Cancel', 'Back', 'the row'])('goes back to the editor as it was after %s', async (way) => {
  await start();
  const { signal } = app.drawn[0];
  if (way === 'Cancel') {
    await inBar('leading');
  } else if (way === 'Back') {
    pressBack();
  } else {
    act(() => longTasks.actions(row()?.id ?? '').stop?.());
  }
  expect([signal.aborted, hasButton('Add'), closed.mock.calls.length]).toEqual([true, true, 0]);
  expect(longTasks.ids()).toEqual([]);
});

it('shows that it is done, and then opens Instagram', async () => {
  const drawing = await start();
  tell(0.9);
  await act(async () => drawing.resolve({ uri: 'cache/drawn.mp4', seconds: 10 }));
  expect([row()?.state.is, app.opened.length]).toEqual(['done', 0]);
  await vi.waitFor(() => expect(app.opened).toHaveLength(1), { timeout: 2_000 });
  expect(longTasks.ids()).toEqual([]);
});

it('never says done of a copy that is not right', async () => {
  const drawing = await start();
  await act(async () => drawing.resolve({ uri: 'cache/drawn.mp4', seconds: 3 }));
  expect([longTasks.ids(), app.opened, hasButton('Add')]).toEqual([[], [], true]);
  await add('Flash');
});
