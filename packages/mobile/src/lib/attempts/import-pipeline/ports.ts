import type { LibraryAccess } from '../../../../modules/video-intake/src/library-contract';
import type { Archive } from '../archive';
import type { CloudDownloads } from '../cloud-downloads';
import type { MatchPorts } from './match-run';
import type { CheckPorts } from './send-check';
import type { GiveAccess, ReopenAssets } from './state';

/** Everything the pipeline asks of the app and the phone. */
export type PipelinePorts = {
  isOn: () => boolean;
  library: () => Archive | null;
  /** Also when the account changes. */
  subscribeLibrary: (listener: () => void) => () => void;
  isInFront: () => boolean;
  subscribeFront: (onFront: () => void) => () => void;
  subscribeNetwork: (listener: () => void) => () => void;
  newId: () => string;
  /** Bytes that a copy may still take. */
  roomLeft: () => number;
  access: () => Promise<LibraryAccess>;
  /** The phone's screen for giving access to more videos. Null where there is none. */
  giveAccess: GiveAccess | null;
  /** Null in a binary that can't. */
  reopen: ReopenAssets | null;
  /** Deletes the files of these jobs of the phone. It never rejects. */
  releaseJobs: (jobs: readonly string[]) => Promise<void>;
  cloud: (
    archive: Archive,
  ) => Pick<CloudDownloads, 'gather' | 'isGathering' | 'subscribe' | 'allowData' | 'cancelAll' | 'queue'>;
  match: MatchPorts;
  /** A post of this saved video is made ready or goes up, so nobody may take it out of the library. */
  isPosting: (videoId: string) => boolean;
  /** Null on a phone that can't look at how a video ends. A run then goes from matching to its end. */
  check: CheckPorts | null;
};
