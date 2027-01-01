import type { PostSituation, Posts } from './post-queue';
import type { PartSender, UploadTicket } from './post-upload';
import type { MobileData, PhoneState, PostFailure, VideoPost } from './video-post';

/** What a failed request means for the post it was about. */
export type Trouble =
  | { kind: 'refused'; reason: PostFailure }
  /** The server, or the account on this phone, is not ready. That never adds up to giving up. */
  | { kind: 'later'; ms: number }
  | { kind: 'dropped' };

export type PostResult = { state: UploadTicket['state']; failure: PostFailure | null };

/** Everything the engine does outside its own state, handed in so it can be tested without a phone. */
export type PostEngineIO = {
  storage: {
    read: (owner: string) => string | null;
    write: (owner: string, posts: string) => void;
    remove: (owner: string) => void;
    /** Every account that has a list on this phone. */
    owners: () => string[];
  };
  files: {
    /** Bytes in a picked video, or null when it is gone. */
    sizeOf: (uri: string) => number | null;
    /** What to call the app's own copy. */
    nameFor: (id: string, uri: string) => string;
    /** Copies a picked video. The original is left alone. */
    keep: (uri: string, owner: string, file: string) => Promise<void>;
    keptSize: (owner: string, file: string) => number | null;
    /** Deletes this account's copies that are not wanted. */
    sweep: (owner: string, wanted: ReadonlySet<string>) => void;
    /** Deletes the copies of every account but this one. */
    clear: (except: string | null) => void;
  };
  parts: PartSender;
  /** The system keeps sending parts it was given while the app is away or closed. */
  systemCarriesOn: boolean;
  server: {
    post: (post: VideoPost) => Promise<UploadTicket>;
    /** How the video is doing, or null when the climb does not list it. */
    find: (post: VideoPost) => Promise<PostResult | null>;
    remove: (post: VideoPost) => Promise<void>;
  };
  explain: (error: unknown) => Trouble;
  /** Whether this account is the one signed in right now. The last check before each request. */
  isOwner: (owner: string) => Promise<boolean>;
  /** Tells the state once it is known, never before this returns, and on every change. Returns the way to stop. */
  watchPhone: (listener: (phone: PhoneState) => void) => () => void;
  makeId: () => string;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  report: (error: unknown) => void;
};

export type NewPost = Partial<Pick<VideoPost, 'id'>> &
  Pick<
    VideoPost,
    'climb' | 'boardUuid' | 'wallSizeId' | 'logUuid' | 'isBoundToLog' | 'edit' | 'clipMs' | 'isCut' | 'attempt'
  > & {
    /** Check before taking a copy. Never persisted or sent to the server. */
    expectedOwner?: string;
    /** Wait for Wi-Fi even when this upload alone is small. */
    waitForWifi?: boolean;
    /** The picked video, wherever the picker put it, or the copy that was made of it. */
    uri: string;
  };

/** Why a video could not even be queued. Nothing was kept, and the picked video is untouched. */
export class PostNotQueued extends Error {
  constructor(readonly reason: 'signed-out' | 'file-gone' | 'too-large' | 'phone-full') {
    super(`Video not queued: ${reason}`);
    this.name = 'PostNotQueued';
  }
}

export type PostsState = PostSituation & { posts: Posts };

export type PostEngine = {
  /** The signed-in account, or null. The old account's posts stop, and stay saved. */
  setOwner: (owner: string | null) => void;
  /** Resolves with the id once the video is safely copied. The picked file is not needed after that. */
  post: (video: NewPost) => Promise<string>;
  /** Returns the id the video goes by from now on, which can be a new one. */
  tryAgain: (id: string) => string;
  discard: (id: string) => void;
  chooseData: (id: string, mobileData: MobileData) => void;
  /** The attempt it was made of knows of it now. */
  linked: (id: string) => void;
  getState: () => PostsState;
  subscribe: (listener: () => void) => () => void;
};
