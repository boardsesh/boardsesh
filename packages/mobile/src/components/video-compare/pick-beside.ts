import type { ComparedClimb } from '../../lib/video-compare/comparison';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { keepPair } from '../../lib/video-compare/keep-pair';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';

type Beside = {
  owner: string;
  climb: ComparedClimb;
  /** The climber's own video. It has a home already, so it is never picked again. */
  mine: PickedVideo & { attempt: NonNullable<PickedVideo['attempt']> };
  /** Asks for the other climber's. Null when they went back from the picker. */
  pickTheirs: () => Promise<PickedVideo | null>;
  /** False once nobody waits for it any more. */
  stillWanted: () => boolean;
};

/**
 * Puts another climber's video, from the phone's own photos, beside one of theirs. The file says nothing about who
 * climbs in it, so the pair has no name. Null when nothing was saved, and then the picked copy is gone too.
 */
export async function pickBeside({ owner, climb, mine, pickTheirs, stillWanted }: Beside) {
  const theirs = await pickTheirs();
  if (!theirs) {
    return null;
  }
  let kept: Awaited<ReturnType<typeof keepPair>> = null;
  try {
    const other = { kind: 'climber', name: null, reel: null } as const;
    kept = stillWanted() ? await keepPair({ owner, climb, picked: [mine, theirs], other, stillWanted }) : null;
    return kept;
  } finally {
    if (!kept) {
      discardVideo(theirs.uri);
    }
  }
}
