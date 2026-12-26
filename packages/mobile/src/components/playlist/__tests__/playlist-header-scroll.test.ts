import { describe, expect, it } from 'vitest';
import { headerNameOpacity, headerScrollStage } from '../playlist-header-scroll';

const BAR = 118;
const HERO = 520;
const FILTERS_END = 640;
const stageAt = (scrollY: number) => headerScrollStage(scrollY, HERO, FILTERS_END, BAR);
const opacityAt = (scrollY: number) => headerNameOpacity(scrollY, HERO, BAR);

describe('the header while a list scrolls', () => {
  it('has its compact buttons well before the name shows, on the way down and back up', () => {
    const offsets = Array.from({ length: 600 }, (_, scrollY) => scrollY);
    const nameShowsFrom = offsets.find((scrollY) => opacityAt(scrollY) > 0)!;
    const compactFrom = offsets.find((scrollY) => stageAt(scrollY) > 0)!;
    // About three frames of a quick drag.
    expect(nameShowsFrom - compactFrom).toBeGreaterThanOrEqual(48);
  });

  it('shows the name fully once the hero has gone under it, and not before its end is near', () => {
    expect(opacityAt(HERO - BAR - 24)).toBe(0);
    expect(opacityAt(HERO - BAR - 12)).toBe(0.5);
    expect(opacityAt(HERO - BAR)).toBe(1);
    expect(opacityAt(2000)).toBe(1);
  });

  it('shows ≡ once the filter bar has gone under the header', () => {
    expect(stageAt(FILTERS_END - BAR - 1)).toBe(1);
    expect(stageAt(FILTERS_END - BAR)).toBe(2);
    expect(headerScrollStage(5000, HERO, 0, BAR)).toBe(1);
  });

  it('is at rest at the top, and until the hero is laid out', () => {
    expect(headerScrollStage(0, 130, 0, BAR)).toBe(0);
    expect(headerScrollStage(400, 0, 0, BAR)).toBe(0);
    expect(headerNameOpacity(400, 0, BAR)).toBe(0);
  });
});
