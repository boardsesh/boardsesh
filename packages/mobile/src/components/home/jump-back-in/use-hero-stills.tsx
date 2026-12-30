import { useMemo, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { AttemptStill } from '../../attempts/AttemptStill';
import { reviewStill } from '../../attempts/review-still';

/** The most that the card draws: four beside a button, three in the fan. */
const MOST_STILLS = 4;

/** A video in review has its picture from the middle. One that is saved has a cover of its own. */
const pictureOf = (clip: ReviewClip | Attempt) => ('coverMs' in clip ? clip : reviewStill(clip));

/**
 * The first few of these videos as pictures, in the order of `clips`. `AttemptStill` hides each from session replays.
 * The same array for as long as the same videos show, so an import that only got further draws none of them again.
 */
export function useHeroStills(
  archive: Archive,
  clips: readonly (ReviewClip | Attempt)[],
  videoIds: readonly string[],
): readonly ReactNode[] {
  const idsText = JSON.stringify(videoIds);
  return useMemo(() => {
    const wanted = new Set(JSON.parse(idsText) as string[]);
    return clips
      .filter(({ id }) => wanted.has(id))
      .slice(0, MOST_STILLS)
      .map((clip) => <AttemptStill key={clip.id} archive={archive} attempt={pictureOf(clip)} style={styles.still} />);
  }, [archive, clips, idsText]);
}

const styles = StyleSheet.create({
  // The slot it sits in has the size and the corners.
  still: { width: '100%', height: '100%', borderRadius: 0 },
});
