// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { app } from './fake-app';
import { alive, mostWhile, press, settled, startOver } from './watching';

import { post, row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownPost, shownRow } from '../../../lib/climb-videos/shown-video';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// The Instagram screen shows the video too, so it waits its turn like every page of the player.

const files = () => alive().map(({ source }) => (typeof source === 'string' ? source : source.uri).split('/').at(-1));

beforeEach(() => {
  startOver();
  goneVideos.clear();
  app.links = async (id) => ({ hlsUrl: `https://videos/${id}.m3u8`, mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

it('waits until the next video is gone too, so there are never three players', async () => {
  const mine = post({ id: 'video-1', uri: 'file:///video-1.mp4', status: { kind: 'queued' } });
  app.posts = [mine];
  const video = shownPost(mine);
  openVideo({
    video,
    list: { videos: [video, shownRow(row({ id: 'video-2' }))], from: { kind: 'climber', userId: 'kim' } },
  });
  render(<VideoScreen id="video-1" onClose={() => {}} />);
  await settled();
  const share = async () => {
    becomes('video-1.mp4', 'readyToPlay', 20);
    await settled();
    newest('video-1.mp4').bufferedPosition = 20;
    reports('video-1.mp4', 0);
    await settled();
    expect(files()).toEqual(['video-1.mp4', 'video-2.m3u8']);
    fireEvent.click(within(screen.getByTestId('page 0')).getByRole('button', { name: 'Share to Instagram' }));
    await settled();
    await settled();
  };
  const back = async () => {
    press('Back');
    await settled();
  };
  // The first time the screen itself still has to load, and by then the others are long gone.
  await share();
  await back();
  expect([await mostWhile(share), files()]).toEqual([2, ['video-1.mp4']]);
  await back();
  expect(files()).toEqual(['video-1.mp4']);
});
