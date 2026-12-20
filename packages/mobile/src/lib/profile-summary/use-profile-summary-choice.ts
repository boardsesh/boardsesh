import { useEffect, useState } from 'react';
import { useFeatureFlagOverrides } from '../feature-flag-overrides';
import { useFeatureFlagsFresh, useProfileSummaryEnabled } from '../../providers/feature-flags-provider';
import { readRememberedProfileSummary, rememberProfileSummary } from './choice-store';

/**
 * True when the Profile tab and profile pages draw the one-scroll Profile (#8682), false for the old
 * sub-tabs. Without this, a cold open drew the wrong one first: PostHog's flags land a beat after the
 * first frame (and are not kept between launches on a phone that has not agreed to analytics), so
 * `profile-summary` read off, and a climber who already had the new Profile saw the old tabs flash and
 * their queries fire before it switched.
 *
 * Until PostHog answers this launch, the Profile follows the flag or the value it last had on this phone.
 * Only a fresh answer is kept: a timeout, or a cached bag re-emitted offline, says nothing new. With the
 * flag off and nothing kept, the first frame is the old tabs, exactly as before.
 *
 * A tester's own switch (Settings › Developer) is an answer already: it is followed as it stands, kept
 * value or not, and never kept itself, so clearing it goes back to what PostHog last said.
 */
export function useProfileSummaryChoice(): boolean {
  const enabled = useProfileSummaryEnabled();
  const fresh = useFeatureFlagsFresh();
  const { overrides } = useFeatureFlagOverrides();
  const pinned = typeof overrides['profile-summary'] === 'boolean';
  // Read once per mount: the kept value only stands in until a fresh answer.
  const [remembered] = useState(readRememberedProfileSummary);
  useEffect(() => {
    if (fresh && !pinned && readRememberedProfileSummary() !== enabled) {
      rememberProfileSummary(enabled);
    }
  }, [fresh, pinned, enabled]);
  return fresh || pinned ? enabled : enabled || remembered;
}
