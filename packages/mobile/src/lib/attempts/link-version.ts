import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { isSameVersion, type VideoVersion } from '../../../modules/video-intake/src/library-contract';

/** Two different videos can have identical metadata. Compare the phone's address in memory
 * without putting it in JSON, a saved clip, an upload or a React key. */
export class LibraryItem {
  // Kept copies play at a reusable file path. Installing one advances the archive revision.
  readonly #identity: string | number;

  constructor(identity: string | number) {
    this.#identity = identity;
  }

  matches(other?: LibraryItem) {
    return other instanceof LibraryItem && this.#identity === other.#identity;
  }

  /** Scope the pending post to this attempt. Never save a Photos address in the post store. */
  postFingerprint(id: string, version?: string) {
    const details = readVersion(version);
    const { bytes = null, editedAtMs = null, ...required } = details ?? {};
    const hash = (fields: unknown[]) => bytesToHex(sha256(utf8ToBytes(JSON.stringify(fields))));
    const item = hash([id, this.#identity, required]);
    return {
      item,
      bytes: bytes === null ? null : hash([item, 'bytes', bytes]),
      editedAt: editedAtMs === null ? null : hash([item, 'editedAt', editedAtMs]),
    };
  }

  get copyRevision() {
    return typeof this.#identity === 'number' ? this.#identity : undefined;
  }
}

export type LinkedSource = { libraryItem?: LibraryItem; version?: string; isKept?: true };

/** A kept copy plays from the archive even after its link is repaired. */
export function sameLinkedSource(before: LinkedSource, now: LinkedSource) {
  return (
    before.isKept === now.isKept &&
    !!before.libraryItem?.matches(now.libraryItem) &&
    isSameVideo(before.version, now.version)
  );
}

/** An iPhone gives the fields in another order every time, and what is stored has to compare as text. */
export function ordered(version: Partial<VideoVersion>): VideoVersion | null {
  return typeof version.durationMs === 'number' &&
    typeof version.width === 'number' &&
    typeof version.height === 'number'
    ? {
        durationMs: version.durationMs,
        width: version.width,
        height: version.height,
        edited: version.edited === true,
        editedAtMs: version.editedAtMs ?? null,
        bytes: version.bytes ?? null,
      }
    : null;
}

/** A new version of the app may have written something this one can't read. Then the next look fills it in. */
export const readVersion = (stored: string | null | undefined) =>
  stored ? ordered(JSON.parse(stored) as Partial<VideoVersion>) : null;

/** For the stored form of two versions. Without one there is nothing that could have changed. */
export function isSameVideo(before: string | null | undefined, now: string | null | undefined): boolean {
  const [one, other] = [readVersion(before), readVersion(now)];
  return !one || !other || isSameVersion(one, other);
}

/** The climber changed the video in their photos while we were busy with it. */
export class VideoChanged extends Error {
  constructor() {
    super('The video changed');
    this.name = 'VideoChanged';
  }
}
