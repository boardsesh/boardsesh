import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vite-plus/test';
import { getBoardLayouts } from '../board-catalogue-cascade';
import { shortSizeLabels } from '../setup-labels';

const layouts = SUPPORTED_BOARDS.flatMap((boardName) =>
  getBoardLayouts(boardName).map(({ id, name }) => ({
    layout: `${boardName} ${id} ${name}`,
    labels: shortSizeLabels(boardName, id).map(({ label }) => label),
  })),
);

describe('shortSizeLabels', () => {
  it('reads well for the whole catalogue', () => {
    expect(layouts.map(({ layout, labels }) => `${layout}: ${labels.join(' | ')}`)).toMatchInlineSnapshot(`
      [
        "kilter 1 Kilter Board Original: 12×14 | 8×12 | 12×12 with kickboard | 7×10 | 12×12 without kickboard | 16×12",
        "kilter 8 Kilter Board Homewall: 7×10 · Full Ride | 7×10 · Mainline | 7×10 · Auxiliary | 10×10 · Full Ride | 10×10 · Mainline | 8×12 · Full Ride | 8×12 · Mainline | 10×12 · Full Ride | 10×12 · Mainline | 10×10 · Auxiliary",
        "tension 9 Original Layout: Full Wall | Half Kickboard | No Kickboard | Short | Short & Narrow",
        "tension 10 Tension Board 2 Mirror: 12×12 | 10×12 | 12×8 | 10×8 | 12×16",
        "tension 11 Tension Board 2 Spray: 12×12 | 10×12 | 12×8 | 10×8 | 12×16",
        "moonboard 1 MoonBoard 2010: Standard",
        "moonboard 2 MoonBoard 2016: Standard",
        "moonboard 3 MoonBoard 2024: Standard",
        "moonboard 4 MoonBoard Masters 2017: Standard",
        "moonboard 5 MoonBoard Masters 2019: Standard",
        "moonboard 6 Mini MoonBoard 2020: Standard",
        "moonboard 7 Mini MoonBoard 2025: Standard",
        "decoy 2 Dungeon Trainer: 12×12 | 8×12 | 8×10",
        "touchstone 1 Winter 2020: Full Size",
        "grasshopper 1 Grasshopper 2020: Master | Ninja | GrandMaster | Master with Tweeners | Ninja with Tweeners",
        "soill 1 Summer 2024: 8×12 | 12×12",
        "woods 1 Original: 8×10 | 12×12",
        "quantum 9101 Standard: XL | L | M",
        "quantum 9104 S Fitness: S Fitness",
      ]
    `);
  });

  it('tells the sizes of every layout apart', () => {
    for (const { layout, labels } of layouts) {
      expect([layout, new Set(labels).size]).toEqual([layout, labels.length]);
    }
  });

  it('has none for a layout that the catalogue doesn’t know, and for a Spraywall', () => {
    expect(shortSizeLabels('kilter', 987654)).toEqual([]);
    expect(shortSizeLabels('spray', 1)).toEqual([]);
  });
});
