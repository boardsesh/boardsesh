// The app's own copy of a video that was shared with it.
//
// iPhone: the share extension copied it to the app group, which only it and the app can open. It is moved
// out of there, which takes no time and no room. Android: the other app lends us its file, and may take
// that back once our activity goes, so it is copied at once.
//
// Both happen natively in the background, and neither reads the video into memory.

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { MAX_BYTES } from '../video-post/video-post';
import type { IncomingVideo } from './incoming-video';
import type { SharedVideo, SharedVideoProblem } from './shared-video-store';

const FOLDER = 'boardsesh-shared-videos';
/** The app group and the folder in it that the extension writes to (patches/expo-share-intent@9.0.0.patch). */
const APP_GROUP = 'group.com.boardsesh.app';
export const EXTENSION_FOLDER = 'shared-videos';
/** What has to stay free on the phone. The extension looks at the same number. */
export const LEAVE_FREE = 100 * 1024 * 1024;
/**
 * The extension looks at this one too. Far more than we upload, because a large video is made smaller before
 * it is posted. Minutes of 4K fit in it.
 */
export const LARGEST_SHARED = 4 * 1024 * 1024 * 1024;

/** Named after the moment it came. A name of the climber's own never gets here. */
const FROM_EXTENSION = /^(\d{13})-[\da-f-]{36}\.[a-z\d]+$/;
/**
 * Its screen has not opened yet. The name says so, because the app can start over before that: a launch can
 * load an update first, and Android may close the app while somebody signs in with their browser.
 */
const WAITING = 'waiting-';
/**
 * Still on its way in. Android can close the app halfway, and half a video plays, so it must not wait for a
 * screen. The next start finds the name, and tells the climber to share it again.
 */
const TAKING = 'taking-';
const NO_SCREEN_YET = /^(waiting-|taking-)(\d{13})-([\da-f-]{36})\.[a-z\d]+$/;
/** Longer than the app takes to open and collect it. */
const COLLECT_WITHIN_MS = 10 * 60_000;
/** Nobody takes an hour to sign in. */
const WAITS_FOR_MS = 60 * 60_000;

export class NoSharedVideo extends Error {
  constructor(readonly problem: SharedVideoProblem) {
    // Never the system's own message: that one names the file.
    super(`Shared video not taken in: ${problem}`);
    this.name = 'NoSharedVideo';
  }
}

const folder = () => new Directory(Paths.cache, FOLDER);
const extensionFolder = (): Directory | null => {
  const group = Platform.OS === 'ios' ? Paths.appleSharedContainers[APP_GROUP] : undefined;
  return group ? new Directory(group, EXTENSION_FOLDER) : null;
};

const EXTENSIONS: Record<string, string> = {
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
  'video/x-matroska': 'mkv',
};

const hasRoomFor = (bytes: number) => Paths.availableDiskSpace - bytes > LEAVE_FREE;

/** The file as the other app left it, and the extension for our copy. */
function givenFile(path: string, mimeType: string): { file: File; extension: string } | null {
  if (Platform.OS === 'ios') {
    // Only its name is used, so nothing outside the extension's folder can be meant.
    const name = path.slice(path.lastIndexOf('/') + 1);
    const from = extensionFolder();
    return from && FROM_EXTENSION.test(name)
      ? { file: new File(from, name), extension: name.slice(name.lastIndexOf('.') + 1) }
      : null;
  }
  // Another app could name one of our own files with any other kind of address.
  return path.startsWith('content://') ? { file: new File(path), extension: EXTENSIONS[mimeType] ?? 'mp4' } : null;
}

type Taken = { uri: string; bytes: number };
type Arrival = { id: string; arrivedMs: number };

/** Takes the video in, or throws `NoSharedVideo`. What the extension left is gone either way. */
export async function takeInVideo(
  { path, bytes, mimeType }: Extract<IncomingVideo, { kind: 'one' }>,
  { id, arrivedMs }: Arrival,
): Promise<Taken> {
  const given = givenFile(path, mimeType);
  // Android apps may leave the size out, for a video that is still in the cloud for example.
  if (!given || bytes === 0 || (bytes === null && Platform.OS === 'ios')) {
    throw new NoSharedVideo('unreadable');
  }
  const { file, extension } = given;
  // Without a size this is only a guess at the room it needs.
  const expected = bytes ?? MAX_BYTES;
  const name = `${arrivedMs}-${id}.${extension}`;
  const kept = new File(folder(), `${TAKING}${name}`);
  try {
    if (expected > LARGEST_SHARED) {
      throw new NoSharedVideo('too-large');
    }
    if (Platform.OS !== 'ios' && !hasRoomFor(expected)) {
      throw new NoSharedVideo('phone-full');
    }
    folder().create({ intermediates: true, idempotent: true });
    await (Platform.OS === 'ios' ? file.move(kept) : file.copy(kept));
    // What the other app said about its size can be wrong.
    const size = kept.exists ? kept.size : 0;
    if (!size) {
      throw new NoSharedVideo('unreadable');
    }
    if (size > LARGEST_SHARED) {
      throw new NoSharedVideo('too-large');
    }
    // Whole, and only now does it get the name that the next start of the app looks for.
    kept.moveSync(new File(folder(), `${WAITING}${name}`));
    return { uri: kept.uri, bytes: size };
  } catch (error) {
    deleteVideo(kept.uri);
    if (Platform.OS === 'ios') {
      // The extension's copy. On Android this is the climber's own video, which is never ours to delete.
      deleteVideo(file.uri);
    }
    if (error instanceof NoSharedVideo) {
      throw error;
    }
    // The extension leaves no file when there was no room for it, and a copy fails halfway for the same reason.
    throw new NoSharedVideo(hasRoomFor(expected) ? 'unreadable' : 'phone-full');
  }
}

/** Its screen is open. The next start of the app has nobody left to keep it for. */
export function stopWaiting(uri: string): string {
  try {
    const file = new File(uri);
    // The same folder, so this is only a new name.
    file.moveSync(new File(folder(), file.name.slice(WAITING.length)));
    return file.uri;
  } catch {
    return uri;
  }
}

/** Also for a file that is not there any more, because Compare took it. */
export function deleteVideo(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // The next start sweeps the folder.
  }
}

function sweep(open: () => Directory | null, isWanted: (name: string) => boolean): File[] {
  const kept: File[] = [];
  // Every start of the app comes through here, so nothing in it may throw.
  try {
    const from = open();
    for (const entry of from?.exists ? from.list() : []) {
      if (entry instanceof File && isWanted(entry.name)) {
        kept.push(entry);
      } else {
        entry.delete();
      }
    }
  } catch {
    // The start after this one tries again.
  }
  return kept;
}

const arrivedAt = (name: string) => Number(NO_SCREEN_YET.exec(name)?.[2]);

type LeftVideo = Pick<SharedVideo, 'id' | 'arrivedMs' | 'stage'>;

/**
 * Deletes what an earlier run of the app left behind, and what the extension wrote for an app that never
 * opened. Resolves the newest video that never got its screen: whole, or cut off while it was being copied.
 */
export function sweepSharedVideos(now: number): LeftVideo | null {
  const isWithin = (span: number, moment: string | undefined) => {
    const age = now - Number(moment);
    return age >= 0 && age <= span;
  };
  sweep(extensionFolder, (name) => isWithin(COLLECT_WITHIN_MS, FROM_EXTENSION.exec(name)?.[1]));
  const left = sweep(folder, (name) => isWithin(WAITS_FOR_MS, NO_SCREEN_YET.exec(name)?.[2]));
  // A share replaces the one before, so more than one means that the app was closed in between.
  const [newest, ...older] = left.sort((one, other) => arrivedAt(other.name) - arrivedAt(one.name));
  older.forEach(({ uri }) => deleteVideo(uri));
  const [, state, , id] = NO_SCREEN_YET.exec(newest?.name ?? '') ?? [];
  if (!newest || !id) {
    return null;
  }
  const arrival = { id, arrivedMs: arrivedAt(newest.name) };
  if (state === TAKING) {
    deleteVideo(newest.uri);
    return { ...arrival, stage: { kind: 'failed', problem: 'interrupted' } };
  }
  return newest.size > 0 ? { ...arrival, stage: { kind: 'ready', uri: newest.uri, bytes: newest.size } } : null;
}
