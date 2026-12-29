import type { LibraryAccess } from '../../../../modules/video-intake/src/library-contract';
import type { Archive } from '../archive';
import type { CloudDownloads } from '../cloud-downloads';
import type { CheckContext } from '../check-questions/types';
import type { ReviewClip } from '../review';
import type { MatchPorts } from './match-run';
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
  cloud: (
    archive: Archive,
  ) => Pick<CloudDownloads, 'gather' | 'isGathering' | 'subscribe' | 'allowData' | 'cancelAll' | 'queue'>;
  match: MatchPorts;
  /** The check of how videos end reads this one now. It is not filed before that is over. Cheap, and asked often. */
  isBeingRead: (videoId: string) => boolean;
  /** What that check found, which can speak against a log. */
  sendCheck: {
    read: (archive: Archive, clips: readonly ReviewClip[]) => Pick<CheckContext, 'readScan' | 'playbackLengths'>;
    subscribe: (listener: () => void) => () => void;
  };
};
