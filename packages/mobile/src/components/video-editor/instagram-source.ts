import type { VideoEdit, VideoLayout, VideoTrim } from '@boardsesh/video-edit';
import type { VideoPostTarget } from '../video-post/video-post-target';

/** Only one video is open at a time. The last one just closes. */
export type InstagramSequence = { position: string; isAdvancing?: boolean; onNext?: () => void };

/** A video on this phone that can go to Instagram, whether it was posted here or not. */
export type InstagramSource = {
  target: VideoPostTarget;
  uri: string;
  width: number;
  height: number;
  clipMs: number;
  bytes: number;
  /** How it opens: the part that is kept, the crop and the sound. The stickers come from what they used last. */
  edit: VideoEdit;
  /** The private selection before the one-minute limit. Used only to explain the cut. */
  savedTrim?: VideoTrim;
  /** The file belongs to the queue or the climber's library, so Instagram only ever gets a copy. */
  isLent: boolean;
  /** Whether it is still the video they are looking at. Left out for a file nobody else can change. */
  isSame?: () => Promise<boolean>;
  /** Not an attempt, so it can say how the send went. */
  isSend: boolean;
  /** A private reminder for the preview only. Never a sticker or part of the caption. */
  checkFinishBeforePost?: true;
  /** On Boardsesh too. Nothing is counted or reported about a video that isn't. */
  isPosted: boolean;
  /**
   * Keeps what they changed about its length and its shape for the next time, once Instagram has it. Without a
   * `trim` or a `layout` that stayed as it was. A null `layout` is all of the video again, as it was filmed.
   */
  onTrimCrop?: (changed: { trim?: VideoTrim; layout?: VideoLayout | null }) => void;
  /** Instagram has it, and can still be reading the file. */
  onOpened: () => void;
  release: () => void;
};
