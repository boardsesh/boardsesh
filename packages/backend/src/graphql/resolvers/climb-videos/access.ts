import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { hostedBetaEnabled } from '../../../services/hosted-beta/worker';

const refusals = {
  /** Not for this climber, or not on this climb. */
  CLIMB_VIDEO_UNAVAILABLE: 'Video unavailable',
  CLIMB_VIDEO_LIMIT: 'Video limit reached',
  CLIMB_VIDEO_ID_REUSED: 'This id belongs to another video',
  /** The Worker did not answer. The same request can work in a moment. */
  CLIMB_VIDEO_BUSY: 'Video service unavailable',
};

export const refusal = (code: keyof typeof refusals) => new GraphQLError(refusals[code], { extensions: { code } });

/** Testers only, for posting and watching alike, until #9078 brings the switches. */
export const isTester = ({ isAuthenticated, userId }: ConnectionContext) =>
  Boolean(isAuthenticated && hostedBetaEnabled(userId));
