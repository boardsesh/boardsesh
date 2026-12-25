import { Platform } from 'react-native';
import type { VideoPlayer, VideoSource } from 'expo-video';

/**
 * How much of a video on the phone an Android player holds ahead: 8 seconds at 39 Mbit/s, 3 at 100.
 *
 * ExoPlayer holds it in Java memory, up to 138 MiB for each player when nobody says otherwise. Many phones
 * give the whole app 192. A file has no use for that, because reading on takes no time. It can go over by
 * 1 MiB and one frame.
 *
 * Don't go lower. A player needs sound as well as picture. Where an edited video has no sound for longer than
 * this, the player is full of picture before the sound is back, and waits forever.
 *
 * Don't give it in seconds instead. That has no upper bound when the sound starts late. And some phones on
 * Android 8 and older start a new decoder for a new view, which has to find the next keyframe in what is held.
 */
export const FILE_READ_AHEAD_BYTES = 40 * 1024 * 1024;

/** A stream has a network to wait for, and keeps what the player gives it. */
function isStream(source: VideoSource): boolean {
  const uri = typeof source === 'object' ? source?.uri : source;
  return typeof uri === 'string' && /^https?:/i.test(uri);
}

/**
 * For every player that can get a file. Call it first, because a new player starts to read right away.
 * iPhones don't have this limit on memory.
 */
export function limitReadAhead(player: Pick<VideoPlayer, 'bufferOptions'>, source: VideoSource): void {
  if (Platform.OS === 'android' && !isStream(source)) {
    player.bufferOptions = { maxBufferBytes: FILE_READ_AHEAD_BYTES };
  }
}
