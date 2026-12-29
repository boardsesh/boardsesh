import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
}));

import {
  accessoryPlatterGeometry,
  accessoryWidthBesideName,
  miniPlayerPhoneGutter,
  miniPlayerSlotCount,
} from '../mini-player-controls';
import { miniPlayerControlHitSlop, miniPlayerSlotSize } from '../mini-player-slot-size';

describe('miniPlayerSlotSize', () => {
  it('draws 48dp slots on the Material card and 44pt ones on the iOS bars', () => {
    expect(miniPlayerSlotSize('materialCard')).toBe(48);
    expect(miniPlayerSlotSize('nativeAccessory')).toBe(44);
    expect(miniPlayerSlotSize('classicAccessory')).toBe(44);
  });

  it('keeps all three buttons on a 360dp phone, with room left for the name', () => {
    const rowWidth = 360 - miniPlayerPhoneGutter('materialCard');
    const widthBesideName = accessoryWidthBesideName(accessoryPlatterGeometry(48), true);
    const slots = miniPlayerSlotCount({
      placement: 'regular',
      rowWidth,
      widthBesideName,
      wide: false,
      host: 'materialCard',
    });
    expect(slots).toBe(3);
    expect(rowWidth - widthBesideName - slots * miniPlayerSlotSize('materialCard')).toBeGreaterThanOrEqual(120);
  });
});

describe('miniPlayerControlHitSlop', () => {
  it('adds no slop to a 48dp slot, so neighbours never overlap', () => {
    expect(miniPlayerControlHitSlop(48, 8)).toBe(0);
    expect(miniPlayerControlHitSlop(44, 8)).toBe(8);
  });
});
