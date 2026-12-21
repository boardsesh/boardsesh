import { describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { offerBoardDownload } from '../offer-board-download';

const track = vi.hoisted(() => vi.fn());
vi.mock('../../analytics', () => ({ track }));
vi.mock('../../../settings', () => ({ offlineBoardKeyForBoard: () => 'spray:4200:4200' }));

describe('board card offers', () => {
  it.each([false, true])('omits private wall identifiers when confirmed is %s', async (confirmed) => {
    track.mockClear();
    const board = { boardType: 'spray', layoutId: 4200, sizeId: 4200 } as UserBoard;
    await offerBoardDownload('board_card', board, 1, async (_board, options) => {
      options?.onDialog?.();
      return confirmed;
    });
    expect(track.mock.calls.map(([event]) => event)).toEqual([
      SHARED_EVENTS.OfflineNudgeShown,
      confirmed ? SHARED_EVENTS.OfflineNudgeAccepted : SHARED_EVENTS.OfflineNudgeDismissed,
    ]);
    const exposure = track.mock.calls[0][1].nudgeExposureId;
    expect(exposure).toEqual(expect.any(String));
    for (const [, properties] of track.mock.calls) {
      expect(properties).toMatchObject({ boardType: 'spray', surface: 'board_card', nudgeExposureId: exposure });
      expect(properties).not.toHaveProperty('scopeKey');
      expect(properties).not.toHaveProperty('layoutId');
    }
  });
});
