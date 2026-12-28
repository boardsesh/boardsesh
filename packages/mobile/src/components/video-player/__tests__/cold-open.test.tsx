// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, resetApp } from './fake-app';
import './player-harness';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { newest, players } from '../../video-compare/__tests__/fake-video';
import { resetNative } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// A link to one video, `/video?id=…`, with nothing about it in memory: a cold start, or a link from a chat.

const ID = '0a1b2c3d-4e5f-4071-8293-a4b5c6d7e8f9';
const MINUTE = 60_000;
const STREAM = '.m3u8';
const UNAVAILABLE = 'This video isn’t available';
const closed = vi.fn();
const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const unavailable = () => screen.queryByRole('region', { name: UNAVAILABLE });

async function open(id: string | undefined) {
  const view = render(<VideoScreen id={id} onClose={closed} />);
  await settled();
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetApp();
  goneVideos.clear();
  resetNative();
  players.length = 0;
  closed.mockClear();
  app.links = async () => ({
    hlsUrl: 'https://videos/linked.m3u8',
    mp4Url: 'https://videos/linked.mp4',
    posterUrl: '',
    expiresAt: new Date(Date.now() + 90 * MINUTE).toISOString(),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a link to one video', () => {
  it('asks the server for that video and plays it on its own', async () => {
    app.linked = async (id) => row({ id });
    await open(ID);
    expect(app.linkedAsked).toEqual([ID]);
    expect(newest(STREAM).source).toMatchObject({ uri: 'https://videos/linked.m3u8' });
    expect(unavailable()).toBeNull();
    expect(screen.getByLabelText('Video by Kim')).toBeTruthy();
    // One video and no list: nothing to swipe on to.
    expect(screen.queryByRole('button', { name: 'Next video' })).toBeNull();
    expect(closed).not.toHaveBeenCalled();
  });

  it('shows nothing while the server is asked', async () => {
    app.linked = () => new Promise(() => {});
    await open(ID);
    expect([unavailable(), players.length, closed.mock.calls.length]).toEqual([null, 0, 0]);
  });

  it.each([
    ['a video this climber may not watch, or one that never was', async () => null],
    ['no answer', async () => Promise.reject(new Error('offline'))],
  ])('says the same thing for %s, with a way to the climbs', async (_label, answer) => {
    app.linked = answer;
    await open(ID);
    expect(unavailable()).toBeTruthy();
    expect(players).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Find a climb' }));
    expect(app.dismissedTo).toEqual(['/(tabs)/climbs']);
    expect(closed).not.toHaveBeenCalled();
  });

  it.each([
    ['upper case', ID.toUpperCase()],
    ['braces', `{${ID}}`],
    ['no dashes', ID.replaceAll('-', '')],
    ['something after it', `${ID}x`],
    ['a path', `../${ID}`],
    ['nothing at all', ''],
  ])('never sends an id with %s, and says it is not there', async (_label, id) => {
    await open(id);
    expect(app.linkedAsked).toEqual([]);
    expect(unavailable()).toBeTruthy();
  });

  it('waits for the sign-in before it asks', async () => {
    app.isSignedIn = false;
    app.linked = async (id) => row({ id });
    const { rerender } = await open(ID);
    expect(app.linkedAsked).toEqual([]);
    app.isSignedIn = true;
    rerender(<VideoScreen id={ID} onClose={closed} />);
    await settled();
    expect(app.linkedAsked).toEqual([ID]);
  });

  it('asks again for the next account, and never shows the answer for the one before', async () => {
    const answers: ((video: unknown) => void)[] = [];
    app.linked = () => new Promise((resolve) => void answers.push(resolve));
    const { rerender } = await open(ID);
    // Another account signs in while the first answer is on its way.
    app.account = 2;
    rerender(<VideoScreen id={ID} onClose={closed} />);
    await settled();
    expect(app.linkedAsked).toEqual([ID, ID]);
    answers[0]?.(row({ id: ID }));
    await settled();
    expect([players.length, unavailable()]).toEqual([0, null]);
    // The new account's answer plays, and is not closed as somebody else's.
    answers[1]?.(row({ id: ID }));
    await settled();
    expect(players.length).toBeGreaterThan(0);
    expect(closed).not.toHaveBeenCalled();
  });

  it('takes a video already on screen away when another account signs in, and asks for that one', async () => {
    app.linked = async (id) => row({ id });
    const { rerender } = await open(ID);
    expect(screen.getByLabelText('Video by Kim')).toBeTruthy();
    app.linked = () => new Promise(() => {});
    app.account = 2;
    rerender(<VideoScreen id={ID} onClose={closed} />);
    await settled();
    expect(app.linkedAsked).toEqual([ID, ID]);
    expect(screen.queryByLabelText('Video by Kim')).toBeNull();
  });

  it('closes, as it always did, in a build without the video player', async () => {
    app.hasVideoPlayer = false;
    await open(ID);
    expect([closed.mock.calls.length, app.linkedAsked]).toEqual([1, []]);
  });

  it('closes without an id', async () => {
    await open(undefined);
    expect([closed.mock.calls.length, app.linkedAsked]).toEqual([1, []]);
  });

  it('leaves a video opened from a card to memory, and asks nothing', async () => {
    openVideo({ video: shownRow(row({ id: ID })) });
    await open(ID);
    expect(app.linkedAsked).toEqual([]);
    expect(players.length).toBeGreaterThan(0);
  });
});
