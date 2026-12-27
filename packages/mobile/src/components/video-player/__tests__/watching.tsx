import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';
import './player-harness';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { videoLikes } from '../../../lib/climb-videos/video-likes';
import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { resetNative, styleOf } from '../../video-post/__tests__/fake-native';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// Somebody who watches a video on its page.

export const STREAM = '.m3u8';
const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
export const settled = () => act(async () => {});
export const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
/** At 1× and faster the speeds are behind one button. */
export const pickSpeed = (name: string) => {
  if (!has(name)) {
    press('Speed');
  }
  press(name);
};
export const has = (name: string) => screen.queryByRole('button', { name }) !== null;
export const player = () => newest(STREAM);
/** The players this phone has right now. */
export const alive = () => players.filter(({ released }) => !released);
/** The most players there were at once, counted each time one is made. */
export async function mostWhile(run: () => void | Promise<void>): Promise<number> {
  let most = 0;
  const made = players.push.bind(players);
  const push = vi.spyOn(players, 'push').mockImplementation((...added) => {
    const length = made(...added);
    most = Math.max(most, alive().length);
    return length;
  });
  await run();
  push.mockRestore();
  return most;
}
/** The names, the rail and the fade behind them. */
export const words = () => {
  const { opacity, pointerEvents } = styleOf(screen.getByTestId('page-words'));
  return { opacity, pointerEvents };
};
export const SHOWN = { opacity: 1, pointerEvents: 'box-none' };
export const AWAY = { opacity: 0, pointerEvents: 'none' };

export async function watch(video = shownRow(row()), from: Partial<VideoToWatch> = { climb, board }) {
  openVideo({ video, ...from });
  const view = render(<VideoScreen id="video-1" onClose={() => {}} />);
  await settled();
  return view;
}
export async function plays(length = 20) {
  becomes(STREAM, 'readyToPlay', length);
  await settled();
  reports(STREAM, player().currentTime);
}

/** Before every test. */
export function startOver() {
  resetApp();
  resetNative();
  videoLikes.clear();
  players.length = 0;
  app.links = async () => ({ hlsUrl: 'https://videos/1.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
}
