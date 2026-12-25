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
  /** Its player is gone. */
  | 'lost'
  | 'failed';

/** Which page is in front, and what the other one of the two players is for. */
export type Turn = {
  active: number;
  /** The page they came from. It keeps its player until the next video needs the room, so going back is at once. */
  before: number | null;
  /** The next video. `given-up`: not before it is in front. */
  ahead: 'not-yet' | 'loading' | 'loaded' | 'given-up';
  /** The video in front is waiting for the network, so nothing else may use it. */
  isStalled: boolean;
};

export const startAt = (active: number): Turn => ({ active, before: null, ahead: 'not-yet', isStalled: false });

export function turnTo(last: Turn, active: number): Turn {
  if (last.active === active) {
    return last;
  }
  // Going back, the next video is the one they come from. It has a player already.
  const ahead = last.active === active + 1 ? 'loaded' : 'not-yet';
  return { active, before: last.active, ahead, isStalled: false };
}

/** The same object when nothing changes. News of a page whose turn is over changes nothing. */
export function hear(turn: Turn, index: number, news: VideoNews): Turn {
  const { active, ahead, isStalled } = turn;
  if (index === active + 1) {
    if (ahead !== 'loading' && ahead !== 'loaded') {
      return turn;
    }
    if (news === 'failed') {
      // It starts over when they get there. By then it may have the phone to itself.
      return { ...turn, ahead: 'given-up' };
    }
    return news === 'loaded' && ahead === 'loading' ? { ...turn, ahead: 'loaded' } : turn;
  }
  if (index !== active) {
    return turn;
  }
  switch (news) {
    case 'room':
      return ahead === 'not-yet' ? { ...turn, ahead: 'loading' } : turn;
    case 'stalls':
      // One that is ready keeps what it has and reads no further. One that is not would only be in the way.
      return isStalled ? turn : { ...turn, isStalled: true, ahead: ahead === 'loading' ? 'given-up' : ahead };
    case 'flows':
      return isStalled ? { ...turn, isStalled: false } : turn;
    case 'lost':
      // Under another screen both are gone, and the one in front comes back first.
      return ahead === 'not-yet' && turn.before === null && !isStalled ? turn : startAt(active);
    default:
      return turn;
  }
}

/** The page that has the second player. There are never more than two: a phone can only do so many at once. */
export function secondPlayer({ active, before, ahead }: Turn, hasNextVideo: boolean): number | null {
  if (hasNextVideo && (ahead === 'loading' || ahead === 'loaded')) {
    return active + 1;
  }
  // One that was given up leaves the network to the video in front.
  return ahead === 'given-up' ? null : before;
}
