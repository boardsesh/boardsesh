import { betaLinkIdentity, type BetaLink } from '@boardsesh/shared-schema';
import type { ShownVideo } from './shown-video';

// Videos that must not be on this phone's screens any more, although a list from the server may still
// have them: lists are up to five minutes old, and a video taken back can take a while to be deleted.
// The id of a climber hides everything of theirs, for one who was blocked. Both kinds of id are uuids.
// Which ones are climbers is known too, because those can be unblocked on another phone.
// A link to Instagram or TikTok that was reported has no id, so it goes by its video: on one climb (`linkId`), or on
// any (`linkVideoId`).

const NOTHING: ReadonlySet<string> = new Set();

export function createGoneVideos() {
  let gone = NOTHING;
  const blocked = new Set<string>();
  const listeners = new Set<() => void>();
  const become = (next: ReadonlySet<string>) => {
    gone = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const show = (ids: readonly string[]) => {
    if (ids.some((id) => gone.has(id))) {
      become(new Set([...gone].filter((id) => !ids.includes(id))));
    }
  };
  const hide = (ids: readonly string[]) => {
    if (ids.some((id) => !gone.has(id))) {
      become(new Set([...gone, ...ids]));
    }
  };
  return {
    get: () => gone,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hide,
    /** Back again: the report did not go through, or the climber was unblocked. */
    show(id: string) {
      blocked.delete(id);
      show([id]);
    },
    /** Everything of a climber who was blocked on this phone. */
    hideClimber(id: string) {
      blocked.add(id);
      hide([id]);
    },
    /** `isBlocked` is what the server says now: whoever was blocked here and is not any more comes back. */
    showUnblocked(isBlocked: (id: string) => boolean) {
      const unblocked = [...blocked].filter((id) => !isBlocked(id));
      for (const id of unblocked) {
        blocked.delete(id);
      }
      show(unblocked);
    },
    /** For the next account. */
    clear() {
      blocked.clear();
      if (gone !== NOTHING) {
        become(NOTHING);
      }
    },
  };
}

export const goneVideos = createGoneVideos();

/** Whether this one is off the screens here, by itself or with everything else of its climber. */
export const isHidden = (gone: ReadonlySet<string>, { id, climber }: Pick<ShownVideo, 'id' | 'climber'>): boolean =>
  gone.has(id) || (climber !== null && gone.has(climber.id));

type LinkOnClimb = Pick<BetaLink, 'climb_uuid' | 'link'>;

/** Of one video on one climb, whichever way its address is written. */
export const linkId = ({ climb_uuid, link }: LinkOnClimb): string => `link:${climb_uuid}:${betaLinkIdentity(link)}`;

/** Of one video on whatever climb it is. */
export const linkVideoId = (link: string): string => linkId({ climb_uuid: '*', link });

export const isLinkHidden = (gone: ReadonlySet<string>, link: LinkOnClimb): boolean =>
  gone.has(linkVideoId(link.link)) || gone.has(linkId(link));
