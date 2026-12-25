import { createPersonServerFlag } from '../person-server-flag';
import { createSystemServerFlag } from '../system-server-flag';
import { canSignPlayback } from './playback-links';
import { isVideoHostingOn } from './worker';

/**
 * The switches for videos on a climb (docs/operations/hosted-beta.md#switches).
 *
 * | Question | Who is let in |
 * |---|---|
 * | `HOSTED_BETA_ENABLED` is not `true`, or there is no Worker | nobody, whatever the flags say |
 * | `FEATURE_FLAG_OVERRIDES` names the flag | everybody, or nobody with `=false` |
 * | PostHog has the flag on for everyone | everybody, also signed out |
 * | PostHog has the flag on for this account | this account |
 * | anything else, no answer from PostHog too | nobody |
 *
 * An answer is kept for a minute, so a change in PostHog is there within one.
 */
function createVideoSwitch(flagKey: string, lastInLine: `system:${string}`) {
  const everyone = createSystemServerFlag({
    flagKey,
    distinctId: lastInLine,
    logLabel: 'HostedBeta',
    outageConsequence: 'videos on climbs stay off until PostHog answers.',
  });
  const account = createPersonServerFlag(flagKey);
  return {
    /** Null asks for somebody who is signed out. */
    isOnFor: async (userId: string | null): Promise<boolean> => {
      if (!isVideoHostingOn()) {
        return false;
      }
      const { enabled, source } = await everyone.resolve();
      // One answer serves everybody once the flag is on for all. Only a flag that
      // PostHog knows and has off for the rest can have testers in it.
      if (enabled || source !== 'posthog' || userId === null) {
        return enabled;
      }
      return account.isEnabledFor(userId);
    },
    resetForTests: () => {
      everyone.resetForTests();
      account.resetForTests();
    },
  };
}

// PostHog puts every id in a fixed place between 0 and 100% and lets in the ones
// below the percentage of a rollout. These stand past 99.999%, so "on for
// everyone" is never the answer while only a part of the climbers is let in.
export const postingSwitch = createVideoSwitch('climb-video-posting', 'system:climb-video-posting:15906');
export const watchingSwitch = createVideoSwitch('climb-video-watching', 'system:climb-video-watching:197411');
export const commentsSwitch = createVideoSwitch('climb-video-comments', 'system:climb-video-comments:283476');

/** Without a key for the links there is nothing to watch, so say so. Null when signed out. */
export const isWatchingOpenFor = async (userId: string | null) =>
  canSignPlayback() && (await watchingSwitch.isOnFor(userId));

/** Reading and writing comments on videos. Without watching there is nothing to talk about. */
export const areCommentsOpenFor = async (userId: string | null) =>
  (await isWatchingOpenFor(userId)) && (await commentsSwitch.isOnFor(userId));
