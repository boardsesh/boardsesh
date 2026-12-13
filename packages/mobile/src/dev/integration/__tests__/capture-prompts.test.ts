import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptyNudgeState,
  shouldShowStravaPrompt,
  type OfflineNudgeState,
} from '../../../lib/offline-nudges/nudge-policy';

const store = vi.hoisted(() => ({ state: null as unknown }));

vi.mock('../../../lib/offline-nudges/nudge-storage', () => ({
  updateNudgeState: async (transition: (current: OfflineNudgeState) => OfflineNudgeState) => {
    store.state = transition(store.state as OfflineNudgeState);
    return store.state;
  },
}));

import { keepStravaOfferOff } from '../capture-prompts';

beforeEach(() => {
  store.state = emptyNudgeState();
});

describe('keepStravaOfferOff', () => {
  it('keeps the Strava offer off the capture device', async () => {
    await keepStravaOfferOff(1_000);
    const state = store.state as OfflineNudgeState;
    expect(state.surfaces.strava_post_session.dismissedForever).toBe(true);
    expect(shouldShowStravaPrompt({ state, nowMs: 10_000_000_000, eligible: true })).toBe(false);
  });

  it('leaves the offline prompt and the shared cooldown alone', async () => {
    await keepStravaOfferOff(1_000);
    const state = store.state as OfflineNudgeState;
    expect(state.lastPromptAtMs).toBeNull();
    expect(state.surfaces.post_session).toEqual(emptyNudgeState().surfaces.post_session);
  });
});
