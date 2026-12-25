// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoSource } from 'expo-video';
import { defaultEdit } from '@boardsesh/video-edit';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => (await import('./fake-reanimated')).reanimated);
vi.mock(
  'react-native-gesture-handler',
  async () => (await import('../../video-post/__tests__/fake-gestures')).gestureHandler,
);
vi.mock('expo-video', async () => (await import('./fake-video')).expoVideo);

import { FILE_READ_AHEAD_BYTES } from '../../../lib/video-read-ahead';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { usePostPreview } from '../../video-post/use-post-preview';
import { useOnePlayer } from '../use-one-player';
import { useSyncedPlayers } from '../use-synced-players';
import { players } from './fake-video';

const FILE = 'file:///data/user/0/app/cache/try%202.mp4';
const PICKED = 'content://media/picker/0/42';
const STREAM = 'https://stream.example/one.m3u8';
const HLS: VideoSource = { uri: STREAM, contentType: 'hls', useCaching: false };

const START = { at: 0, rate: 1 };
const SECONDS = { a: 20, b: 20 };
const EDIT = defaultEdit(20_000);
const readEdit = () => EDIT;
const NO_MOVES: never[] = [];

const preview = (uri: string) => renderHook(() => usePostPreview(uri, 20_000, readEdit, false));
const alone = (source: VideoSource) => renderHook(() => useOnePlayer('a', source, SECONDS, NO_MOVES, START));
const together = (a: string, b: string) => {
  const sources = { a, b };
  return renderHook(() => useSyncedPlayers(sources, SECONDS, NO_MOVES, START));
};
const limits = () => players.map(({ bufferOptions }) => bufferOptions?.maxBufferBytes ?? null);

beforeEach(() => {
  players.length = 0;
  resetNative();
  native.os = 'android';
});
afterEach(cleanup);

describe('how far a player reads ahead on Android', () => {
  it('is a little of a file that is about to be posted', () => {
    preview(FILE);
    preview(PICKED);
    expect(limits()).toEqual([FILE_READ_AHEAD_BYTES, FILE_READ_AHEAD_BYTES]);
  });

  it('is a little of one file, and up to the player for a stream', () => {
    alone(FILE);
    alone(HLS);
    alone(STREAM);
    expect(limits()).toEqual([FILE_READ_AHEAD_BYTES, null, null]);
  });

  it('is a little of each of two files, and goes by the video when one of them is a stream', () => {
    together(FILE, PICKED);
    together(STREAM, FILE);
    together(FILE, STREAM);
    expect(limits()).toEqual([
      FILE_READ_AHEAD_BYTES,
      FILE_READ_AHEAD_BYTES,
      null,
      FILE_READ_AHEAD_BYTES,
      FILE_READ_AHEAD_BYTES,
      null,
    ]);
  });
});

it('leaves every player on an iPhone as it is', () => {
  native.os = 'ios';
  preview(FILE);
  alone(FILE);
  together(FILE, FILE);
  expect(players.map(({ bufferOptions }) => bufferOptions)).toEqual([null, null, null, null]);
});
