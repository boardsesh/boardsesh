import type { ShownVideo } from './shown-video';

/** One of their own that goes up again gets another id. It is still the same file. */
const isSame = (one: ShownVideo, other: ShownVideo): boolean =>
  one.id === other.id || (one.post !== null && one.post.uri === other.post?.uri);

/** What they swipe through: the page's list, and the video they tapped in front of it when it is not in there. */
export const startList = (opened: ShownVideo, handed: readonly ShownVideo[]): readonly ShownVideo[] =>
  handed.some(({ id }) => id === opened.id) ? handed : [opened, ...handed];

/**
 * The same list with what came in after it. What they have been given keeps its place while they watch, also
 * a video that is gone by now, or the page under their finger would be another one. So only the videos after
 * the last known one are new. One that is posted meanwhile goes on top, and waits for the next visit.
 */
export function growList(known: readonly ShownVideo[], live: readonly ShownVideo[]): readonly ShownVideo[] {
  const isKnown = (video: ShownVideo) => known.some((each) => isSame(each, video));
  const last = live.findLastIndex(isKnown);
  const added = live.slice(last + 1);
  return added.length > 0 ? [...known, ...added] : known;
}
