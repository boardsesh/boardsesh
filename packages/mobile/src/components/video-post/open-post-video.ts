import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import type { VideoPostSurface } from '@boardsesh/analytics';
import type { ClipCrop, VideoEdit, VideoTrim } from '@boardsesh/video-edit';
import type { PublishedOn } from '../../lib/attempts/post-links';
import type { ReviewSession } from '../../lib/attempts/review-session';
import { postScreenOpens } from '../../lib/see-through-screen';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import type { LinkedSend } from '../../lib/video-post/open-linked-send';
import { sendsByClimb } from '../../lib/video-post/send-selection';
import type { Attempt, Undated } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { VideoPostTarget } from './video-post-target';

/** A picked video and where it goes. An archive draft only borrows the original. */
export type VideoDraft = {
  target: VideoPostTarget;
  video: PickedVideo;
  bytes: number;
  /** Null when the file doesn't say. */
  filmedMs: number | null;
  /** Of a library video whose file didn't say. Its log is never a guess, and a new one goes in this session. */
  undated?: Undated;
  /** For a library video, keep ownership and its private id out of the upload queue. */
  archive?: {
    owner: string;
    attempt: Attempt;
    /** Private bounds stay here, even when a batch reopens a shorter post edit. */
    savedTrim?: VideoTrim;
    edit: VideoEdit;
    current: () => boolean;
    /** Keeps a file of ours where it is until the returned function is called. Nothing else moves it by itself. */
    hold?: () => () => void;
    /** For a file of ours: whether it is still there. */
    isHere?: () => boolean;
    /** False once it left the library, such as after Undo of an import. Then nothing of it goes up. */
    isSaved?: () => Promise<boolean>;
    /** For the next time, on the private video itself. Null takes the one it has off. */
    saveCrop: (crop: ClipCrop | null) => void;
    /** With the log the video went on, when the phone knows which. */
    onQueued: (postId: string, log: PublishedOn | null) => void;
    /** The video is in the climber's own photos, and open until `release`. */
    linked?: Pick<LinkedSend, 'isSame' | 'release'>;
  };
  /** Whose file it still is until it is posted. Without one it is the Post screen's from the start. */
  lender?: { onPosted: () => void };
};

/** Only the climb. The Post screen opens the phone's picker for the video itself. */
export type EmptyDraft = { target: VideoPostTarget; video: null };

/** A single private video or a selection of sends, only for Instagram. */
export type ClipDraft = { instagram: { archive: Archive } & ({ attempt: Attempt } | { ids: readonly string[] }) };

/** The last save has known IDs. A session needs a fresh lookup when Post opens. */
export type SeveralDraft = {
  several: { archive: Archive; surface: VideoPostSurface } & (
    | {
        ids: readonly string[];
        /** In memory only. A different take or edit must open for review. */
        firstChoices: ReadonlyMap<string, Attempt>;
        /** The climb of the first one, for the bar while a single send is read. */
        climbName: string;
      }
    | { session: ReviewSession }
  );
};

type AnyDraft = VideoDraft | EmptyDraft | SeveralDraft | ClipDraft;

/** Two quick taps on + open one picker. */
const ONE_TAP_MS = 1_000;

// In memory, because a route's address is written to logs and to analytics, and a file's is nobody's
// business. Opening a stale draft after restart never reopens the archive.
const drafts = new Map<string, AnyDraft>();
let lastAskedAt = -Infinity;

function openDraft(draft: Exclude<AnyDraft, EmptyDraft>): void {
  const id = randomUUID();
  drafts.set(id, draft);
  postScreenOpens(id, { hasVideo: true });
  router.push({ pathname: '/post-video', params: { id } });
}

/** Opens the Post screen with a picked video. The screen owns the file from here on, unless it is lent. */
export const openPostVideo = (draft: VideoDraft): void => openDraft(draft);

/** Opens it for several sends, one after the other. */
export const openPostSends = (
  archive: Archive,
  sends: readonly Attempt[],
  surface: VideoPostSurface,
  alternateIds: readonly string[] = [],
): void =>
  openDraft({
    several: {
      archive,
      surface,
      ids: [...sends.map(({ id }) => id), ...alternateIds],
      firstChoices: sendsByClimb(sends),
      climbName: sends[0]?.climbName ?? '',
    },
  });

export const openSessionPosts = (archive: Archive, session: ReviewSession): void =>
  openDraft({ several: { archive, surface: 'saved', session } });

/** Opens the copy for Instagram of a private video, a send or an attempt. */
export const openClipForInstagram = (archive: Archive, attempt: Attempt): void =>
  openDraft({ instagram: { archive, attempt } });

/** Keep the order they tapped, including different videos of the same climb. */
export function openSendsForInstagram(archive: Archive, sends: readonly Attempt[]): void {
  if (archive.current() && sends.length > 0 && sends.every(({ outcome }) => outcome === 'send')) {
    openDraft({ instagram: { archive, ids: sends.map(({ id }) => id) } });
  }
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

export const videoDraft = (id: string | undefined): AnyDraft | null =>
  (id === undefined ? undefined : drafts.get(id)) ?? null;

export const dropVideoDraft = (id: string): void => {
  drafts.delete(id);
};
