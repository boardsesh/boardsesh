// The box the climber just picked in Android's own list (android-system-list.ts).
//
// The board picker only learns from it which board they are at; the connect
// comes later, from the bulb, and lists the box again (connect-without-scan.ts)
// instead of sending them back to Android's list. Listed, never connected by
// itself. Held as long as the picker holds a box for the board it turns out to
// be (pending-board-recognition.ts), and dropped at sign-out.

import type { SystemListTarget } from './android-system-list';
import type { DiscoveredDevice } from './types';

const RECENT_PICK_MS = 10 * 60 * 1000;

let recentPick: { target: SystemListTarget; device: DiscoveredDevice; pickedAt: number } | null = null;

export function noteSystemListPick(target: SystemListTarget, device: DiscoveredDevice): void {
  recentPick = { target, device, pickedAt: Date.now() };
}

export function recentSystemListPick(target: SystemListTarget): DiscoveredDevice | null {
  if (recentPick?.target !== target || Date.now() - recentPick.pickedAt >= RECENT_PICK_MS) {
    return null;
  }
  return recentPick.device;
}

export function clearRecentSystemListPick(): void {
  recentPick = null;
}
