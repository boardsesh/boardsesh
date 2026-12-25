import { vi } from 'vitest';

/** The Bluetooth context of a phone that holds the board. */
export function connectedBluetooth(staleCurrentHold: { queueItemUuid: string; lastCurrentChangeAt: number } | null) {
  return {
    isConnected: true,
    staleCurrentHold,
    reassertWall: vi.fn(),
    armUndoWallChangeToast: vi.fn(),
    sendFramesToBoard: vi.fn(async () => true),
    wallHeldByOtherUser: false,
  };
}
