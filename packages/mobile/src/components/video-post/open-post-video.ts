import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import type { VideoEdit, VideoTrim } from '@boardsesh/video-edit';
import type { PublishedOn } from '../../lib/attempts/post-links';
import { postScreenOpens } from '../../lib/see-through-screen';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import type { LinkedSend } from '../../lib/video-post/open-linked-send';
import type { ApprovedLog, LogOfPost } from './use-log-to-post';
import type { VideoPostTarget } from './video-post-target';

/** A picked video and where it goes. An archive draft only borrows the original. */
export type VideoDraft = {
  target: VideoPostTarget;
  video: PickedVideo;
  bytes: number;
  /** Null when the file doesn't say. */
  filmedMs: number | null;
  /** For a library video, keep ownership and its private id out of the upload queue. */
  archive?: {
    owner: string;
    /** Private bounds stay here, even when a batch reopens a shorter post edit. */
    savedTrim?: VideoTrim;
    edit: VideoEdit;
    current: () => boolean;
    /** With the log the video went on, when the phone knows which. */
    onQueued: (postId: string, log: PublishedOn | null) => void;
    /** The video is in the climber's own photos, and open until `release`. */
    linked?: Pick<LinkedSend, 'isSame' | 'release'>;
    /** An in-memory batch opens either a local editor or an already queued copy. */
    batch?:
      | {
          kind: 'select';
          /** What they picked last time. Null for a video that isn't in the selection, or has to be looked at again. */
          chosen: ApprovedLog | null;
          revisiting: boolean;
          add: (edit: VideoEdit, log: ApprovedLog) => void;
          /** What they picked last time no longer counts: they changed the video since. */
          takeBack: () => void;
        }
      | { kind: 'queued'; id: string; log: LogOfPost };
  };
  /** Whose file it still is until it is posted. Without one it is the Post screen's from the start. */
  lender?: { onPosted: () => void };
};

/** Only the climb. The Post screen opens the phone's picker for the video itself. */
export type EmptyDraft = { target: VideoPostTarget; video: null };

/** Two quick taps on + open one picker. */
const ONE_TAP_MS = 1_000;

// In memory, because a route's address is written to logs and to analytics, and a file's is nobody's
// business. Opening a stale draft after restart never reopens the archive.
const drafts = new Map<string, VideoDraft | EmptyDraft>();
let lastAskedAt = -Infinity;

/** Opens the Post screen with a picked video. The screen owns the file from here on, unless it is lent. */
export function openPostVideo(draft: VideoDraft): void {
  const id = randomUUID();
  drafts.set(id, draft);
  postScreenOpens(id, { hasVideo: true });
  router.push({ pathname: '/post-video', params: { id } });
}

/**
 * Opens the phone's picker for a video of this climb, on top of a Post screen that nobody sees yet. The phone
 * only hands a video over once all of it is copied, and doesn't say when its picker closes. This way the Post
 * screen is what the picker closes on.
 */
export function pickVideoToPost(target: VideoPostTarget): void {
  const now = performance.now();
  if (now - lastAskedAt < ONE_TAP_MS) {
    return;
  }
  lastAskedAt = now;
  const id = randomUUID();
  drafts.set(id, { target, video: null });
  postScreenOpens(id, { hasVideo: false });
  router.push({ pathname: '/post-video', params: { id, picks: 'yes' } });
}

export const videoDraft = (id: string | undefined): VideoDraft | EmptyDraft | null =>
  (id === undefined ? undefined : drafts.get(id)) ?? null;

export const dropVideoDraft = (id: string): void => {
  drafts.delete(id);
};
