import { requireOptionalNativeModule } from 'expo-modules-core';

export type EndingReading = {
  /** Could not read this movie. Skip it and continue the batch. */
  unreadable?: 1;
  /** The sole field of a five-second replay that requires a manual answer. */
  reviewOnlyStartMs?: number;
  /** Another body was detected and no isolated replay could be verified. */
  reviewOnlyCrowded?: 1;
  /** Accompanies unavailable when another person may have been in frame. */
  reviewOnlyInterrupted?: 1;
  anchorMs?: number;
  rank?: number;
  mirrorSupport?: 1;
  /** Only moves unanswered clips up for review. Keeps the check on a logged send. */
  framedSupport?: 1;
  /** A pause can require a tap even without a score. Only a scored match in two views can return 1. */
  matchReview?: 0 | 1;
  unavailable?: 1;
  /** The phone paused the batch until the climber retries after cooling down. */
  cooling?: 1;
  /** Earlier climb for manual review. Requires both trim boundaries. */
  trimReleaseMs?: number;
  /** Only with a valid earlier cut. Moves it up the list without accepting a result. */
  earlierSupport?: 1;
  /** An idle opening only. Always keep the original end on this time base. */
  setupStartMs?: number;
  setupDurationMs?: number;
  trimStartMs?: number;
  trimEndMs?: number;
};

/**
 * Each owner is a SHA-256 account key. Only opaque movie and manifest names
 * cross the provider boundary. Paths are file URIs under directory(owner).
 * Rejects with a fixed code, never a provider exception or a path.
 */
export interface AttemptStorage {
  /** Opt-in iOS test only. The peak covers this app process since launch. */
  readFinishMemory?(): { currentBytes: number; lifetimePeakBytes?: number } | null;
  endingNeedsCooling?(): boolean;
  /** Optional iOS-only local review, available with the model in the native build. */
  reserveEnding?(): string;
  cancelEnding?(token: string): void;
  /** Optional iOS turn review. Opening is a live Photos handle or null for an archive movie. */
  reviewTurns?(token: string, owner: string, id: string, opening: string | null): Promise<Record<string, number>>;
  /** Empty results need manual review. An interrupted scanner can retry the same clip. */
  reviewEnding?(token: string, owner: string, id: string): Promise<EndingReading>;
  /** Only a locally open Photos video from video-intake. Keep it open until the check returns. */
  reviewOpenEnding?(token: string, uri: string): Promise<EndingReading>;
  directory(owner: string): Promise<string>;
  checksum(owner: string, sourceUri: string): Promise<string>;
  /** Explicit picker or iCloud consent only. False means picker dismissed. */
  connect(owner: string): Promise<boolean>;
  disconnect(owner: string): Promise<void>;
  list(owner: string): Promise<string[]>;
  /** Idempotent for immutable files. Reusing a name with different contents fails. */
  put(owner: string, name: string, sourceUri: string): Promise<void>;
  /** Requires a new destination. Verify the content before committing it. */
  get(owner: string, name: string, destinationUri: string): Promise<void>;
  remove(owner: string, name: string): Promise<void>;
}

export const attemptStorage = requireOptionalNativeModule<AttemptStorage>('BoardseshAttemptStorage');

export interface AttemptLinksFile {
  name: string;
  /** Milliseconds. Only good for telling that a file is not the one read before. */
  changed: number;
  /** A record with other versions, or a newer one still in iCloud. Read it whatever `changed` says. */
  unsettled: boolean;
}

export interface AttemptLinksVersion {
  id: string;
  /** Null when it is too big or not text. Its id still counts as seen. */
  text: string | null;
}

export interface AttemptLinksRecord {
  name: string;
  /** Every version iCloud holds, the current one first. */
  versions: AttemptLinksVersion[];
}

/**
 * The list of linked videos in the climber's own iCloud, apart from attemptStorage and with its own
 * on and off. A record is `<uuid>.json`, at most 64 KB, a still `<uuid>.<digits>.jpg`, at most 200 KB,
 * ids in lower case. File URIs are under attemptStorage.directory(owner). Files stay on the device and
 * iCloud uploads them when it can. Rejects with the codes of attemptStorage.
 */
export interface AttemptLinksCloud {
  /** Explicit consent only. Every other call fails until this ran under the Apple Account in use now. */
  connect(owner: string): Promise<void>;
  /** Leaves the files where they are. */
  disconnect(owner: string): Promise<void>;
  /**
   * Includes files that are only in iCloud. A file that isn't in the list was not removed: a removal is a
   * record. `trouble` is why iCloud isn't uploading, for example ERR_NO_SPACE.
   */
  list(owner: string): Promise<{ files: AttemptLinksFile[]; trouble: string | null }>;
  /** Waits up to `waitMs` (30 s at most) for all of them together. What did not come is in `pending`. */
  readRecords(
    owner: string,
    names: string[],
    waitMs: number,
  ): Promise<{ records: AttemptLinksRecord[]; pending: string[] }>;
  /**
   * `seen` holds the ids of the versions this text was made from, empty for a new record. False means the
   * record has changed since and nothing was written: read it again. Works offline.
   */
  writeRecord(owner: string, name: string, text: string, seen: string[]): Promise<boolean>;
  /** After writeRecord answered true for a record with several versions. Removes only the others in `seen`. */
  settleRecord(owner: string, name: string, seen: string[]): Promise<void>;
  /** The first still under a name stays, also when this one looks different. */
  putStill(owner: string, name: string, sourceUri: string): Promise<void>;
  /** New destinations by name. Waits like readRecords and answers the names that did not come. */
  getStills(owner: string, destinationUris: Record<string, string>, waitMs: number): Promise<string[]>;
  removeStill(owner: string, name: string): Promise<void>;
}

/** iPhone and iPad only. Null on Android, in a browser and in an app from before this module. */
export const attemptLinksCloud = requireOptionalNativeModule<AttemptLinksCloud>('BoardseshAttemptLinks');
