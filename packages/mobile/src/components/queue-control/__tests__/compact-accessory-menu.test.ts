import { describe, expect, it } from 'vitest';
import { DEFAULT_MINI_PLAYER_BUTTONS } from '../../../lib/mini-player-buttons';
import {
  accessoryPlatterGeometry,
  accessoryWidthBesideName,
  miniPlayerSlotCount,
  recordRowWidth,
  resolveMiniPlayerControls,
  rowLayoutKey,
  wideRowCapacityWidth,
} from '../mini-player-controls';

const shape = {
  placement: 'regular',
  wide: true,
  host: 'nativeAccessory',
  widthBesideName: accessoryWidthBesideName(accessoryPlatterGeometry(64), true),
} as const;

describe('compact iPad mini player', () => {
  it('retains the menu on resize and after reattaching in the same 375pt window', () => {
    // A resize can deliver the 355pt platter before the new window dimensions.
    // Remounting in the narrow window first measures the entire window.
    const landscape = rowLayoutKey({ windowWidth: 834, sideInsetLeft: 0, sideInsetRight: 0 });
    const compact = rowLayoutKey({ windowWidth: 375, sideInsetLeft: 0, sideInsetRight: 0 });
    const resized = recordRowWidth(null, { layoutKey: landscape, measured: 355 });
    const initial = recordRowWidth(null, { layoutKey: compact, measured: 375 });
    const reattached = recordRowWidth(initial, { layoutKey: compact, measured: 355 });
    for (const record of [resized, reattached]) {
      const rowWidth = wideRowCapacityWidth(record, compact);
      const slotCount = miniPlayerSlotCount({ ...shape, rowWidth });
      const controls = resolveMiniPlayerControls({
        slotCount,
        layout: DEFAULT_MINI_PLAYER_BUTTONS,
        isAvailable: () => true,
        singleSlotShowsBulb: true,
        bulbAvailable: true,
        workoutOutcome: false,
        wideLayout: true,
        moreAvailable: true,
        paneMode: 'none',
      });
      expect(controls.more).toBe(true);
      expect(controls.trailing).toEqual(['lightbulb', 'log']);
      expect(controls.leading).toEqual([]);
    }
  });

  it('reserves 140pt for the name and makes no room for a fourth button', () => {
    expect(miniPlayerSlotCount({ ...shape, rowWidth: 345 })).toBe(2);
    expect(miniPlayerSlotCount({ ...shape, rowWidth: 346 })).toBe(3);
    expect(miniPlayerSlotCount({ ...shape, rowWidth: 409 })).toBe(3);
    expect(miniPlayerSlotCount({ ...shape, rowWidth: 410 })).toBe(4);
  });

  it('keeps the compact allowance out of the minimized bar and Material card', () => {
    expect(miniPlayerSlotCount({ ...shape, rowWidth: 355, placement: 'inline' })).toBe(1);
    expect(miniPlayerSlotCount({ ...shape, rowWidth: 355, host: 'materialCard' })).toBe(2);
  });
});
