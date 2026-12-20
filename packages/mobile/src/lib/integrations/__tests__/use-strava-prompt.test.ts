// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { emptyNudgeState, type OfflineNudgeState } from '../../offline-nudges/nudge-policy';

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  updateNudgeState: vi.fn(),
}));

vi.mock('../../analytics', () => ({ track: mocks.track }));
vi.mock('../../offline-nudges/nudge-storage', () => ({ updateNudgeState: mocks.updateNudgeState }));

import { useStravaPrompt } from '../use-strava-prompt';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateNudgeState.mockImplementation(async (transition: (current: OfflineNudgeState) => OfflineNudgeState) =>
    transition(emptyNudgeState()),
  );
});

describe('useStravaPrompt', () => {
  it('counts the impression once, with the stored show count', async () => {
    const { rerender } = renderHook((props: { shown: boolean }) => useStravaPrompt({ ...props, remainingSlots: 4 }), {
      initialProps: { shown: true },
    });
    rerender({ shown: true });
    await waitFor(() =>
      expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.StravaPromptShown, {
        surface: 'session_summary',
        remainingSlots: 4,
        shownCount: 1,
      }),
    );
    expect(mocks.updateNudgeState).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledTimes(1);
  });

  it('still tracks the impression when the storage write fails', async () => {
    mocks.updateNudgeState.mockRejectedValue(new Error('disk full'));
    renderHook(() => useStravaPrompt({ shown: true, remainingSlots: null }));
    await waitFor(() =>
      expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.StravaPromptShown, {
        surface: 'session_summary',
        remainingSlots: null,
        shownCount: null,
      }),
    );
  });

  it('counts nothing while the offer is not on screen', async () => {
    renderHook(() => useStravaPrompt({ shown: false, remainingSlots: 4 }));
    await Promise.resolve();
    expect(mocks.updateNudgeState).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
