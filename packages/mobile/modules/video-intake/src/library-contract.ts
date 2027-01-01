/**
 * A video that stays in the phone's own library. Opaque: `ph://…` on an iPhone, `content://…` on Android. It is
 * its own type so that code that moves or deletes files can never be handed one.
 */
export type VideoLink = string & { readonly __videoLink: true };

/**
 * - `unasked`: the phone has not asked yet. Until then only `access` and `ask` work, everything else says `access`.
 * - `limited`: only the videos the climber chose for us, and the ones we saved ourselves.
 * - `blocked`: somebody else decides, such as a parent. Settings don't help.
 *
 * Android needs no permission and always says `all`.
 */
export type LibraryAccess = 'unasked' | 'all' | 'limited' | 'denied' | 'blocked';

/**
 * What tells one version of a video from the next. `editedAtMs` is null before iOS 18 and on Android, and `bytes`
 * on an iPhone, which doesn't say. A date of change is left out on purpose: marking a favourite moves it.
 */
export type VideoVersion = {
  durationMs: number;
  width: number;
  height: number;
  edited: boolean;
  editedAtMs: number | null;
  bytes: number | null;
};

export type LinkedVideo = { link: VideoLink; takenMs: number | null; version: VideoVersion };

/**
 * Why a picked video can't be linked. It can still be copied with `load`.
 * - `access`: we may not read it from the library.
 * - `cloud`: Android only. The video is not on the phone, and its link would not last.
 * - `room`: Android keeps a limited number of links for each app and drops the oldest without a word.
 * - `unsupported`: whoever showed the video gives no lasting link.
 */
export type NoLinkReason = 'access' | 'cloud' | 'room' | 'unsupported';

export type PickedLink = { index: number; video: LinkedVideo } | { index: number; reason: NoLinkReason };

/**
 * - `gone` can also mean that it left the limited selection, which the phone doesn't tell apart.
 *   On Android it can pass: after an update of the phone's own media app its picker knows no video until it has
 *   looked again. So say it, and never remove a link or an attempt because of it.
 * - `unreadable`: not known right now, so keep what is stored and don't offer Remove for it.
 */
export type LinkLook =
  | { state: 'here'; video: LinkedVideo }
  | { state: 'gone' }
  | { state: 'access' }
  | { state: 'unreadable' };

/**
 * - `cloud`: only in iCloud, and `network` was not allowed.
 * - `offline`: only in iCloud, and the network didn't bring it.
 * - `access`: the climber turned our access off.
 * - `gone`: see `LinkLook`.
 */
export type LibraryErrorCode =
  | 'cloud'
  | 'offline'
  | 'full'
  | 'access'
  | 'gone'
  | 'unreadable'
  | 'cancelled'
  | 'busy'
  | 'unavailable';

/** The code is all there is. Names, ids and errors of the system stay on the native side. */
export class VideoLibraryError extends Error {
  readonly code: LibraryErrorCode;

  constructor(code: LibraryErrorCode) {
    super(code);
    this.name = 'VideoLibraryError';
    this.code = code;
  }
}

/**
 * `uri` plays until `release`, and not after. `isCopy`: the phone could not hand out the video as it is, so this
 * is a temporary file, which `release` deletes.
 * The `uri` can hold the file name the video has in the climber's library. Keep it out of logs and crash reports.
 */
export type OpenVideo = {
  /** Android only. Opaque, valid only until this opening is released. Never persist it. */
  scanHandle?: string;
  uri: string;
  durationMs: number;
  isCopy: boolean;
  /** iOS only. Length before removing slow motion, verified against the selected frames and the opened file. */
  slowMotionDurationMs?: number;
};

export type VideoOpening = {
  opened: Promise<OpenVideo>;
  /** 0 to 1, only while the phone fetches the video from iCloud. */
  onProgress(listener: (fraction: number) => void): void;
  /** Stops an opening, or closes what was opened. Safe at any time and more than once. */
  release(): void;
};

export type VideoLibrary = {
  /** Never shows anything. */
  access(): Promise<LibraryAccess>;
  /**
   * Lets the phone ask, once. With `readChosen`, and only when this very question was answered with a limited
   * selection, `chosen` holds what was selected in it. Anywhere else it is empty.
   */
  ask(options: { readChosen: boolean }): Promise<{ access: LibraryAccess; chosen: LinkedVideo[] }>;
  /** Apple's own screen for a limited selection. Only what is new in it, without `skipped` photos. iPhone only. */
  extend(): Promise<{ chosen: LinkedVideo[]; skipped: number }>;
  /**
   * Links for the videos of a pick that is still open, in the order of the pick. `holder` is an opaque key for
   * whoever keeps them. Android only lets us read a video until every holder has called `forget`.
   */
  link(job: string, holder: string): Promise<PickedLink[]>;
  /** In the order of `links`. Never uses the network. */
  look(links: readonly VideoLink[]): Promise<LinkLook[]>;
  /** A small JPEG in the cache folder. The caller owns the file. Without `atMs` the phone's own picture. */
  still(link: VideoLink, options: { atMs: number | null; edge: number }): Promise<{ uri: string }>;
  /** The one way to a video: for the player, for frames and for the cutter, which takes the `uri` too. */
  open(link: VideoLink, options: { network: boolean }): VideoOpening;
  /** Where `holder` still holds links, for a sweep. Always empty on an iPhone, which keeps no such list. */
  held(holder: string): Promise<VideoLink[]>;
  forget(holder: string, links: readonly VideoLink[]): Promise<void>;
  /** How many links Android lets the app keep. null on an iPhone, which has no limit. */
  room(): Promise<{ used: number; most: number } | null>;
  /**
   * Saves a video that the app filmed. Asking again with the same `key` returns the first one as long as it is
   * there, also after the app was ended in the middle, so a video never lands in the library twice. The file
   * stays. `unavailable` where this phone can't.
   */
  save(video: { key: string; uri: string; takenMs: number; holder: string }): Promise<LinkedVideo>;
  /** The link of this `key` is stored elsewhere now. */
  saved(key: string): Promise<void>;
  /** iPhone with full access only. The id is the phone's, and only good on this phone. */
  makeAlbum(title: string): Promise<string>;
  /** false when the climber deleted the album. Never touches the videos themselves. */
  fillAlbum(album: string, change: { add: readonly VideoLink[]; remove: readonly VideoLink[] }): Promise<boolean>;
  /** Ids that every device on the same iCloud Photos knows. null for a video that has none yet. */
  sharedIds(links: readonly VideoLink[]): Promise<(string | null)[]>;
  /**
   * The way back. null as a whole where the phone could only do it by comparing the content of videos, which is
   * before iOS 27 and on Android. null for one that is not here, or here more than once.
   */
  fromSharedIds(ids: readonly string[]): Promise<(VideoLink | null)[] | null>;
};

/** Unknown on either side counts as the same: a new version of iOS starts to say more than the last one did. */
export function isSameVersion(before: VideoVersion, now: VideoVersion): boolean {
  const same = (one: number | null, other: number | null) => one === null || other === null || one === other;
  return (
    before.durationMs === now.durationMs &&
    before.width === now.width &&
    before.height === now.height &&
    before.edited === now.edited &&
    same(before.editedAtMs, now.editedAtMs) &&
    same(before.bytes, now.bytes)
  );
}
