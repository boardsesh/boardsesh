import { withNudgeDismissed } from '../../lib/offline-nudges/nudge-policy';
import { updateNudgeState } from '../../lib/offline-nudges/nudge-storage';

/**
 * Captures end sessions (tutorial and showcase teardowns, smoke flows). The
 * summary's Strava offer would take the prompt slot and ask the backend for
 * Strava's athlete slots, a query no recording holds. Marking it dismissed on
 * the isolated test device keeps it off without production code reading any
 * capture configuration. The offline prompt is untouched: this changes only
 * the Strava surface, not the shared cross-prompt cooldown.
 */
export async function keepStravaOfferOff(nowMs: number = Date.now()): Promise<void> {
  await updateNudgeState((state) => withNudgeDismissed(state, 'strava_post_session', 'forever', nowMs));
}
