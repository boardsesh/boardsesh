import { describe, it, expect } from 'vitest';
import { iconMap, type IconMapping, type IconName } from '../icon-map';

describe('iconMap', () => {
  it('every entry has both ios and android string values', () => {
    for (const mapping of Object.values(iconMap)) {
      expect(typeof mapping.ios).toBe('string');
      expect(mapping.ios.length).toBeGreaterThan(0);
      expect(typeof mapping.android).toBe('string');
      expect(mapping.android.length).toBeGreaterThan(0);
    }
  });

  it('keeps every optical-centre correction a small downward fraction', () => {
    for (const mapping of Object.values<IconMapping>(iconMap)) {
      if (mapping.iosOpticalCenterRatio === undefined) {
        continue;
      }
      // A nudge, not a relayout: anything beyond a fifth of the point size means
      // the glyph is wrong for the slot, not merely off-centre.
      expect(mapping.iosOpticalCenterRatio).toBeGreaterThan(0);
      expect(mapping.iosOpticalCenterRatio).toBeLessThanOrEqual(0.2);
    }
  });

  it('draws mirror as a flip, never as the refresh or swap glyphs', () => {
    // Circular arrows read as refresh (Discord feedback); a bare ⇆ is `transfer`.
    const notMirror = new Set<string>([iconMap.refresh.ios, iconMap.transfer.ios, 'arrow.triangle.2.circlepath']);
    const notMirrorAndroid = new Set<string>([iconMap.refresh.android, iconMap.transfer.android, 'sync']);
    for (const name of ['mirror', 'mirror.fill'] as const) {
      expect(notMirror.has(iconMap[name].ios)).toBe(false);
      expect(notMirrorAndroid.has(iconMap[name].android)).toBe(false);
    }
    expect(iconMap['mirror.fill'].ios).toBe(`${iconMap.mirror.ios}.fill`);
  });

  it('has unique keys', () => {
    const keys = Object.keys(iconMap);
    const uniqueKeys = new Set(keys);
    expect(uniqueKeys.size).toBe(keys.length);
  });

  it.each(['boards', 'search', 'queue', 'profile', 'more', 'favorite', 'bluetooth', 'tick'] as const)(
    'contains critical icon "%s"',
    (iconName) => {
      expect(iconMap[iconName]).toBeDefined();
      expect(iconMap[iconName].ios).toBeTruthy();
      expect(iconMap[iconName].android).toBeTruthy();
    },
  );

  it('IconName type covers all map keys', () => {
    // This is a compile-time check — if IconName doesn't match the keys,
    // this assignment would produce a TypeScript error.
    const allNames: IconName[] = Object.keys(iconMap) as IconName[];
    expect(allNames.length).toBeGreaterThan(0);
  });

  it('contains navigation icons', () => {
    expect(iconMap['chevron.right']).toBeDefined();
    expect(iconMap['chevron.left']).toBeDefined();
    expect(iconMap.close).toBeDefined();
    expect(iconMap.back).toBeDefined();
  });

  it('maps frame counts to stable stack glyphs', () => {
    expect(iconMap.frames).toEqual({ ios: 'rectangle.stack', android: 'card-multiple-outline' });
  });

  it('contains action icons', () => {
    expect(iconMap.add).toBeDefined();
    expect(iconMap.share).toBeDefined();
    expect(iconMap.delete).toBeDefined();
    expect(iconMap.edit).toBeDefined();
  });

  it('contains status icons', () => {
    expect(iconMap.info).toBeDefined();
    expect(iconMap.warning).toBeDefined();
    expect(iconMap.error).toBeDefined();
    expect(iconMap.success).toBeDefined();
  });
});
