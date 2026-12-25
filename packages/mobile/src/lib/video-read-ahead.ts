import { Platform } from 'react-native';
import type { VideoPlayer, VideoSource } from 'expo-video';

/**
 * How much of a video on the phone an Android player holds ahead: two seconds at 100 Mbit/s.
 *
 * ExoPlayer holds it in Java memory, up to 138 MiB for each player when nobody says otherwise. Many phones
 * give the whole app 192. A file has no use for that, because reading on takes no time.
 *
 * Don't go much lower. In some files the sound of a second or two comes after all of its picture, and a
 * player that is full before it has both waits forever. It can go over by 1 MiB and one frame.
 */
export const FILE_READ_AHEAD_BYTES = 24 * 1024 * 1024;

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
