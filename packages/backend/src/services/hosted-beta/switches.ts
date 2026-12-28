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
 * | Signed out | nobody: videos need an account, and so does every link to one |
 * | `FEATURE_FLAG_OVERRIDES` names the flag | every account, or nobody with `=false` |
 * | PostHog has the flag on for everyone | every account |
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
  const isOnForEveryone = async () => isVideoHostingOn() && (await everyone.resolve()).enabled;
  return {
    /** Null asks for somebody who is signed out, and the answer is always no. */
    isOnFor: async (userId: string | null): Promise<boolean> => {
      if (userId === null || !isVideoHostingOn()) {
        return false;
      }
      const { enabled, source } = await everyone.resolve();
      // One answer serves everybody once the flag is on for all. Only a flag that
      // PostHog knows and has off for the rest can have testers in it.
      if (enabled || source !== 'posthog') {
        return enabled;
      }
      return account.isEnabledFor(userId);
    },
    /** On for every account, also one made a minute from now. Never asks about anybody. */
    isOnForEveryone,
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

/**
 * Watching, and reading and writing comments: those have no switch of their own.
 * Without a key for the links there is nothing to watch, so say so. Null when signed out,
 * and then it is false: every signed link opens the whole folder of a video, poster too.
 */
export const isWatchingOpenFor = async (userId: string | null) =>
  userId !== null && canSignPlayback() && (await watchingSwitch.isOnFor(userId));

/**
 * Whoever signs up now can watch. What www may say about videos on a climb to somebody
 * who is signed out, without letting them watch.
 */
export const isWatchingOpenForNewAccounts = async () => canSignPlayback() && (await watchingSwitch.isOnForEveryone());
