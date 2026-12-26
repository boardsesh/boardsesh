import type { LibraryAccess, LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import type { LinkState } from './types';

/**
 * Why a linked video can't play, by what the climber can do about it.
 * - `ask`: the phone has not asked for access yet.
 * - `settings`: they turned it off. `blocked`: somebody else did, and Settings don't help.
 * - `choose`: it is not among the videos they gave us, or it was deleted. The phone doesn't tell which.
 * - `find`: it came along from another phone, and nobody has said yet which video it is here.
 */
export type Trouble =
  | 'ask'
  | 'settings'
  | 'blocked'
  | 'choose'
  | 'find'
  | 'gone'
  | 'cloud'
  | 'offline'
  | 'full'
  | 'broken';

export const canRead = (access: LibraryAccess) => access === 'all' || access === 'limited';

/** `isPerVideo`: the phone gives access to each video by itself, as Android does. Lost, it only comes back with a pick. */
export function troubleOf(
  code: LibraryErrorCode,
  link: LinkState | undefined,
  access: LibraryAccess,
  isPerVideo: boolean,
): Trouble {
  // The phone found the video before it said one of these.
  if (code === 'cloud' || code === 'offline' || code === 'full') {
    return code;
  }
  if (access === 'unasked') {
    return 'ask';
  }
  if (!canRead(access)) {
    return access === 'blocked' ? 'blocked' : 'settings';
  }
  if (link === 'unmatched') {
    return 'find';
  }
  if (code === 'gone' || code === 'access') {
    // With full access again, the next try gets it.
    const withAll = code === 'gone' || isPerVideo ? 'gone' : 'broken';
    return access === 'limited' ? 'choose' : withAll;
  }
  return 'broken';
}

/** Removing it is only offered where the video itself may never come back. */
export const canRemove = (trouble: Trouble) => trouble === 'gone' || trouble === 'choose' || trouble === 'find';
