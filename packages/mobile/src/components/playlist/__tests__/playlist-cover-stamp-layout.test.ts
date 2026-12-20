import { describe, expect, it } from 'vitest';
import { COVER_STAMP_SPECS, coverStampFaceOuter, coverStampGeometry } from '../playlist-cover-stamp-layout';

describe('coverStampGeometry', () => {
  it('draws a 22pt capsule with an 18pt face and the count on the 160pt card, 12pt in', () => {
    const stamp = coverStampGeometry('card160', { face: true, countText: '24' }, 160);
    expect(stamp?.kind).toBe('facePill');
    expect(stamp?.faceSize).toBe(18);
    expect(stamp?.box).toMatchObject({ x: 12, y: 160 - 12 - 22, h: 22 });
  });

  it('draws a 26pt capsule with a 22pt face on the hero, 16pt in', () => {
    const stamp = coverStampGeometry('hero', { face: true, countText: '1.2k' }, 180);
    expect(stamp).toMatchObject({ kind: 'facePill', faceSize: 22, pillHeight: 26 });
    expect(stamp?.box).toMatchObject({ x: 16, y: 180 - 16 - 26 });
  });

  it('draws only a 16pt face on the 104pt card, and nothing for a count alone', () => {
    const face = coverStampGeometry('card104', { face: true, countText: '24' }, 104);
    expect(face?.kind).toBe('face');
    expect(face?.box.w).toBe(coverStampFaceOuter(16));
    expect((face?.box.y ?? 0) + (face?.box.h ?? 0)).toBe(104 - COVER_STAMP_SPECS.card104.inset);
    expect(coverStampGeometry('card104', { face: false, countText: '24' }, 104)).toBeNull();
  });

  it('draws a count-only capsule for your own list and a Boardsesh one', () => {
    expect(coverStampGeometry('card160', { face: false, countText: '24' }, 160)?.kind).toBe('countPill');
    expect(coverStampGeometry('hero', { face: false, countText: '24' }, 180)?.kind).toBe('countPill');
  });

  it('draws a lone face at 0 saves', () => {
    expect(coverStampGeometry('card160', { face: true, countText: null }, 160)?.kind).toBe('face');
  });

  it('draws nothing with nothing to say, or on the quick tile and the 240pt cover', () => {
    expect(coverStampGeometry('card160', { face: false, countText: null }, 160)).toBeNull();
    expect(coverStampGeometry('tile56', { face: true, countText: '24' }, 56)).toBeNull();
    expect(coverStampGeometry('detail', { face: true, countText: '24' }, 240)).toBeNull();
  });

  it('widens with the count, so the plate keeps clear of the longest one', () => {
    const short = coverStampGeometry('card160', { face: true, countText: '7' }, 160);
    const long = coverStampGeometry('card160', { face: true, countText: '999k' }, 160);
    expect(long?.box.w ?? 0).toBeGreaterThan(short?.box.w ?? 0);
    // Even the widest stays in the card's left half.
    expect((long?.box.x ?? 0) + (long?.box.w ?? 0)).toBeLessThan(80 + 12);
  });
});
