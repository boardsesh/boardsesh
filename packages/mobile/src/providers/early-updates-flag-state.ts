/**
 * The "Get updates early" switch (the `pr-beta` OTA branch).
 *
 * Three answers on purpose. A POSITIVE flag, because the feature ships hidden
 * and a `*-kill` switch reads unresolved as on. But "off" here does more than
 * hide a row: it moves a member back to the regular track. That must only
 * follow a flag bag that says off, never an empty one.
 *
 * What each answer actually is: `on` is exactly `true`. `off` is exactly
 * `false`, which PostHog gives for any key missing from a NON-EMPTY bag, fresh
 * or cached, so a flag that does not exist yet reads off. `unknown` is no value
 * at all: PostHog has never loaded flags on this install (first launch with no
 * network, analytics unavailable). A failed request does not produce it on an
 * install that has loaded flags before; that re-emits the cached bag.
 *
 * Kept out of `feature-flags-provider.tsx` so the provider stays under the
 * source-file length cap; the provider re-exports both names.
 */
export type EarlyUpdatesFlagState = 'on' | 'off' | 'unknown';

export function earlyUpdatesFlagState(flagValue: boolean | string | undefined): EarlyUpdatesFlagState {
  if (flagValue === true) {
    return 'on';
  }
  return flagValue === false ? 'off' : 'unknown';
}
