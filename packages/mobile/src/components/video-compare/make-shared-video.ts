import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import type { Side } from '@boardsesh/video-compare';
import { VideoCutError } from '../../../modules/video-cut/src';
import { canSaveVideo, composePair, saveVideo } from '../../../modules/video-cut/src/pair';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { openReelVideo } from '../../lib/instagram-share';
import { releaseClip } from '../../lib/temporary-share-image';
import { isOwnPair, type Comparison } from '../../lib/video-compare/comparison';
import { keepSharedVideo, sharedVideoSize, sharedVideoUri } from '../../lib/video-compare/comparison-store';
import { takePicture } from '../../lib/video-edit/exporter';
import { matchesCutLength } from '../../lib/video-post/smaller-copy';
import { saveVideo as openShareSheet } from '../video-player/use-share-video';
import { CANVAS, MARK, type ExportPlan, type PlannedPicture } from './export-plan';

/** What the phone does for a share. A story and a test bring their own. */
export const phoneTools = {
  canSaveVideo,
  composePair,
  takePicture,
  kept: sharedVideoUri,
  sizeOf: sharedVideoSize,
  keep: keepSharedVideo,
  discard: (uri: string, generation: number) => releaseClip(uri, generation, false),
  saveVideo,
  openReel: (videoUri: string) => openReelVideo({ videoUri }),
  openShareSheet,
};
export type ShareTools = typeof phoneTools;

export type StandingPictures = Record<PlannedPicture, RefObject<ViewInstance | null>>;

type SharedVideoRequest = {
  comparison: Pick<Comparison, 'id' | 'other'>;
  look: string;
  plan: ExportPlan;
  sources: Record<Side, string>;
  pictures: StandingPictures;
  /** The account that shares. Nothing that is made here outlives its sign-out. */
  generation: number;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
};

const PICTURE_WIDTH: Record<PlannedPicture, number> = { words: CANVAS.width, mark: MARK.width };

/** Makes the video of a comparison and keeps it with that comparison. Leaves nothing else behind, however it ends. */
export async function makeSharedVideo(
  { comparison, look, plan, sources, pictures, generation, signal, onProgress }: SharedVideoRequest,
  tools: ShareTools,
): Promise<string> {
  if (!isOwnPair(comparison)) {
    throw new VideoCutError('ERR_SOURCE', 'A comparison with somebody else in it stays on this phone');
  }
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  signal.addEventListener('abort', stop);
  const forget = subscribeAuthCredentialGenerationChanges(stop);
  const check = () => {
    if (signal.aborted || stopping.signal.aborted || !isAuthCredentialGenerationCurrent(generation)) {
      throw new VideoCutError('ERR_CANCELLED', 'The video is not wanted any more');
    }
  };
  const taken: string[] = [];
  const take = async (picture: PlannedPicture) => {
    check();
    const { uri } = await tools.takePicture(pictures[picture], PICTURE_WIDTH[picture]);
    taken.push(uri);
    return uri;
  };
  try {
    const images = { words: await take('words'), mark: await take('mark') };
    check();
    const [below, above] = plan.sides.map(({ side, ...place }) => ({ ...place, sourceUri: sources[side] }));
    const made = await tools.composePair(
      {
        ...plan,
        sides: [below, above],
        layers: plan.layers.map(({ picture, ...layer }) => ({ ...layer, imageUri: images[picture] })),
      },
      { signal: stopping.signal, onProgress },
    );
    try {
      // It can be finished in the moment they stop it.
      check();
      if (made.bytes <= 0 || !matchesCutLength(made.seconds * 1000, plan.seconds * 1000)) {
        throw new VideoCutError('ERR_CUT', 'The finished video is not as long as the comparison');
      }
      return tools.keep(comparison.id, look, made.uri);
    } catch (error) {
      tools.discard(made.uri, generation);
      throw error;
    }
  } finally {
    forget();
    signal.removeEventListener('abort', stop);
    taken.forEach((uri) => tools.discard(uri, generation));
  }
}
