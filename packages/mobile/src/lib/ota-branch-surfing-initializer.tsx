import { useEffect, useMemo, useState } from 'react';
import { reportHandledError } from './error-reporting';
import { setOtaBranchSurfingState } from './ota-branch-surfing-state';
import { isSurfingBuildForThisLaunch, runChannelOverrideCleanupOnce } from './ota-channel-override-cleanup-run';

/**
 * Clears a legacy channel override on a Branch Surfing build and publishes
 * whether this launch is ready for it (`ota-branch-surfing-state.ts`). Renders
 * nothing; mounted once at the app root.
 */
export function OtaBranchSurfingInitializer() {
  // Fingerprint-bound required headers distinguish Branch Surfing-capable
  // binaries from EAS previews. Updates.channel cannot do that: a legacy
  // persisted override changes the value exposed for this launch.
  const branchSurfingBuild = useMemo(() => isSurfingBuildForThisLaunch(), []);
  const [cleanupSettled, setCleanupSettled] = useState(!branchSurfingBuild);

  useEffect(() => {
    if (!branchSurfingBuild) {
      return;
    }

    let cancelled = false;
    // Shared with the launch update gate, which needs the same answer to know
    // whether the launch-time manifest request went out under a stale override.
    void runChannelOverrideCleanupOnce()
      .then((cleanupRun) => {
        // The cleanup no longer reloads (#6006). When it cleared an override
        // that really was in effect, Updates.channel still names the retired
        // channel for this JS runtime and xprem reads it when resolving a
        // preview action. Stay not-ready for this runtime: the gate's reload,
        // or the next launch, starts one whose channel is the baked one.
        if (!cancelled && !cleanupRun.staleOverrideActive) {
          setCleanupSettled(true);
        }
      })
      .catch((error: unknown) => {
        reportHandledError(error, { tags: { source: 'ota', op: 'clear-legacy-channel-override' } });
      });

    return () => {
      cancelled = true;
    };
  }, [branchSurfingBuild]);

  // Publish what we resolved so surfaces outside this subtree (the QA launch
  // gate, the user drawer) can read it without redoing the work. Written in an
  // effect, not during render, so a subscriber is never notified mid-render.
  useEffect(() => {
    setOtaBranchSurfingState({ surfingBuild: branchSurfingBuild, ready: cleanupSettled });
  }, [branchSurfingBuild, cleanupSettled]);

  return null;
}
