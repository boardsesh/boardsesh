import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import type { AttemptProject } from '../../lib/attempts/types';
import type { BoardConfig } from '../../providers/drawer-host-provider';

/** A climb with its holds. Its grade is the one for the angle in `board`. */
export type FoundClimb = { climb: Climb; board: BoardConfig };

/** The climb that somebody chose for a video. */
export type ClimbPick = {
  /** At the angle and the way round that the video shows. */
  project: AttemptProject;
  /** The log that `project` is on, when the phone has all of it. */
  log?: AscentFeedItem;
  /** Not there when the row was tapped before its climb had come, or when nobody has its holds. */
  found?: FoundClimb;
};
