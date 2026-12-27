import type { BetaLinkTarget } from './use-beta-link-form';

/**
 * A link that is added from logs of the climber is of their own video. A row can stand for several logs, and then it
 * doesn't say which. Without logs, nothing is known about whose video it is.
 */
export const fromTheirLogs = (
  logUuids: readonly string[] | undefined,
): Pick<BetaLinkTarget, 'isOwnVideo' | 'tickUuid'> =>
  logUuids ? { isOwnVideo: true, tickUuid: logUuids.length === 1 ? logUuids[0] : undefined } : {};
