// Sends a video in the parts the server asked for, each from a small file of its own.
//
// The upload task can only send a whole file, never a stretch of one, so a part has to exist as a
// file before it can go. That costs disk space, up to the size of the video, and it is paid in full
// only where it buys something:
//
// - iPhone: every remaining part is written and handed over at once. The system goes on sending
//   those while the climber is in Instagram, and even after it closed Boardsesh to free memory. A
//   part that waited for its turn would wait until the app is opened again.
// - Android, and a video that must wait for Wi-Fi: two at a time, 16 MB. The app sends them itself,
//   also while Android 14's job keeps it running in the background, so more files would only take up
//   space. OkHttp sends them on threads of its own, so a stopped activity doesn't stop them.
//
// Each file goes as soon as its part has landed, and no file is written that would leave the phone
// with less than 100 MB. Then the parts go in turns on an iPhone too.
//
// What the library can't do: after a relaunch it no longer knows the parts the system is still
// sending or has sent. The server does, so the queue asks there. And a climber who swipes the app
// away stops the parts with it. That is how iPhones work.
//
// With `native-video-upload` on, none of this sends a new video: `native-upload.ts` hands all of it to the native side.
// A post stays with the way it started on, so both can be at work after an update.

import { Directory, File, FileMode, Paths, UploadTask } from 'expo-file-system';
import { keptVideo } from './kept-videos';
import { nativeUploads, sweepNativeUploads } from './native-uploads';
import type { PartSender } from './post-upload';

const FOLDER = 'video-post-parts';
const LEAVE_FREE = 100 * 1024 * 1024;

const folder = () => new Directory(Paths.cache, FOLDER);
const partFile = (postId: string, part: number) => new File(folder(), `${postId}-${part}`);
const isWritten = (file: File, length: number) => file.exists && file.size === length;

/**
 * The system's own message can name the video's folder, and that is named after the account. This one
 * goes into error reports, so it only says what kind of trouble it was.
 */
function withoutPath(error: unknown, part: number): Error {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown';
  return new Error(`Part ${part} could not be written (${code})`);
}

/** The library cancels an upload when its task is garbage collected. */
const underWay = new Set<UploadTask>();

export const videoParts: PartSender = {
  native: nativeUploads,
  // One that is written already takes no more room. Counting it again would call a phone full that
  // is only full of this video's own parts.
  hasRoom: ({ id }, { number, length }) =>
    isWritten(partFile(id, number), length) || Paths.availableDiskSpace - length > LEAVE_FREE,
  async write({ id, owner, file }, { number, offset, length }) {
    const target = partFile(id, number);
    if (isWritten(target, length)) {
      return;
    }
    let got: number;
    try {
      if (target.exists) {
        target.delete();
      }
      folder().create({ intermediates: true, idempotent: true });
      // Reads one part at a time from the open file. File.slice() would load the whole video first.
      const video = keptVideo(owner, file).open(FileMode.ReadOnly);
      try {
        video.offset = offset;
        const bytes = await video.readBytes(length);
        got = bytes.byteLength;
        if (got === length) {
          await target.write(bytes);
        }
      } finally {
        video.close();
      }
    } catch (error) {
      throw withoutPath(error, number);
    }
    if (got !== length) {
      throw new Error('The video ended before its last part');
    }
  },
  async send({ id }, { number, url }, { signal, alone, onSent }) {
    const task = new UploadTask(partFile(id, number), url, {
      httpMethod: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      // iPhone only. In the background session a part keeps going without the app, over mobile data too.
      sessionType: alone ? 'background' : 'foreground',
      signal,
      onProgress: ({ bytesSent }) => onSent(bytesSent),
    });
    underWay.add(task);
    try {
      const { status } = await task.uploadAsync();
      if (status < 200 || status > 299) {
        throw new Error(`Part ${number} was turned down with ${status}`);
      }
    } finally {
      underWay.delete(task);
    }
  },
  sweep(isWanted) {
    // Parts are counted from 1. Number 0 asks about the whole post.
    sweepNativeUploads((postId) => isWanted(postId, 0));
    try {
      const parts = folder();
      for (const entry of parts.exists ? parts.list() : []) {
        const [, postId, part] = /^(.+)-(\d+)$/.exec(entry.name) ?? [];
        if (!postId || !isWanted(postId, Number(part))) {
          entry.delete();
        }
      }
    } catch {
      // In the cache folder, so the phone can reclaim them too.
    }
  },
};
