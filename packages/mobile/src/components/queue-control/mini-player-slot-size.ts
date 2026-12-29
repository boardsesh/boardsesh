import { ACCESSORY_SLOT_WIDTH, type MiniPlayerHost } from './mini-player-controls';

/** Material's minimum touch target. */
export const MATERIAL_CARD_SLOT_WIDTH = 48;

/**
 * How wide one control on the bar is drawn. `miniPlayerSlotCount` keeps counting
 * in 44s for the Material card too, so its wider slots come out of the name (4dp
 * each) and never cost a small Android phone a button.
 */
export function miniPlayerSlotSize(host: MiniPlayerHost): number {
  return host === 'materialCard' ? MATERIAL_CARD_SLOT_WIDTH : ACCESSORY_SLOT_WIDTH;
}

/** A 48dp slot is already a full target, and slop would reach into the next slot. */
export function miniPlayerControlHitSlop(size: number, slop: number): number {
  return size >= MATERIAL_CARD_SLOT_WIDTH ? 0 : slop;
}
