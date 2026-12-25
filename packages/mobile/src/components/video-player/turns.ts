/** What a page tells about its video. */
export type VideoNews =
  /** The one in front has read far enough ahead to share the network. */
  | 'room'
  /** It ran dry, and it goes on again. */
  | 'stalls'
  | 'flows'
  /** It can play, whether or not it may already. */
  | 'loaded'
  | 'plays'
  /** Its player is gone, or something is over the page and none will come. */
  | 'lost'
  | 'failed';

/** Which page is in front, and what the other one of the two players is for. */
export type Turn = {
  active: number;
  /** It can play. */
  isReady: boolean;
  /** The page they came from. It keeps its player until the next video gets one, so going back is at once. */
  before: number | null;
  /** The next video. `room`: it may load, once there is one. `given-up`: not before it is in front. */
  ahead: 'not-yet' | 'room' | 'loading' | 'loaded' | 'given-up';
  /** The video in front is waiting for the network, so nothing else may use it. */
  isStalled: boolean;
  /** It would not play, and nothing has since. */
  hasFailed: boolean;
};

export const startAt = (active: number): Turn => ({
  active,
  isReady: false,
  before: null,
  ahead: 'not-yet',
  isStalled: false,
  hasFailed: false,
});

export function turnTo(last: Turn, active: number): Turn {
  if (last.active === active) {
    return last;
  }
  if (last.hasFailed) {
    // Without a player it starts over when they come back to it, instead of still saying that it failed.
    return startAt(active);
  }
  // Going back, the next video is the one they come from. One that never got to play waits for room like any other.
  return last.active === active + 1 && last.isReady
    ? { ...startAt(active), ahead: 'loaded' }
    : { ...startAt(active), before: last.active };
}

const hasNext = ({ ahead }: Turn) => ahead === 'loading' || ahead === 'loaded';

/** The same object when nothing changes. News of a page whose turn is over changes nothing. */
export function hear(turn: Turn, index: number, news: VideoNews): Turn {
  const { active, ahead, isStalled } = turn;
  if (index === active + 1) {
    // They went back from it before it could play. It kept its player, and it is the next one now.
    const isKept = turn.before === index;
    if (news === 'failed' && (hasNext(turn) || isKept)) {
      // It starts over when they get there. By then it may have the phone to itself.
      return { ...turn, before: null, ahead: 'given-up' };
    }
    return news === 'loaded' && (ahead === 'loading' || isKept) ? { ...turn, before: null, ahead: 'loaded' } : turn;
  }
  if (index !== active) {
    return turn;
  }
  switch (news) {
    case 'loaded':
      return turn.isReady && !turn.hasFailed ? turn : { ...turn, isReady: true, hasFailed: false };
    case 'failed':
      return turn.hasFailed ? turn : { ...turn, hasFailed: true };
    case 'room':
      return ahead === 'not-yet' ? { ...turn, ahead: 'room' } : turn;
    case 'stalls':
      // One that is ready keeps what it has and reads no further. One that is not would only be in the way.
      return isStalled ? turn : { ...turn, isStalled: true, ahead: ahead === 'loading' ? 'given-up' : ahead };
    case 'flows':
      return isStalled ? { ...turn, isStalled: false } : turn;
    case 'lost': {
      // Under another screen both are gone, and the one in front comes back first.
      const isBare = secondPlayer(turn) === null && ahead === 'not-yet';
      return isBare && !turn.isReady && !isStalled ? turn : { ...startAt(active), hasFailed: turn.hasFailed };
    }
    default:
      return turn;
  }
}

/** Gives the second player to the next video, or takes it back, by whether there is one that can load. */
export function settle(turn: Turn, canLoadNext: boolean): Turn {
  if (turn.ahead === 'room' && canLoadNext && !turn.isStalled) {
    return { ...turn, ahead: 'loading', before: null };
  }
  // Not back to the page before: that one has let go of its player.
  return hasNext(turn) && !canLoadNext ? { ...turn, ahead: 'given-up' } : turn;
}

/** The page that has the second player. There are never more than two: a phone can only do so many at once. */
export const secondPlayer = (turn: Turn): number | null => (hasNext(turn) ? turn.active + 1 : turn.before);
