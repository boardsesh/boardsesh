import type { LinkedVideo } from '../../../modules/video-intake/src/library-contract';

/**
 * How videos come in, once the climber knows what happens to them.
 * - `copy`: from the phone's picker into Boardsesh. With a reason they expected links.
 * - `link`: from the picker, and the videos stay in their photos.
 * - `chosen`: the ones they just gave us access to, so there is nothing left to pick.
 */
export type ImportWay =
  | { kind: 'copy'; reason?: 'access' }
  | { kind: 'link' }
  | { kind: 'chosen'; videos: readonly LinkedVideo[] };
