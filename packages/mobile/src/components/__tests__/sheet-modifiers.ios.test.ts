import { describe, expect, it, vi } from 'vitest';

vi.mock('@expo/ui/swift-ui/modifiers', () => ({
  ignoreSafeArea: ({ edges }: { edges: string }) => `under the ${edges} edge`,
  preferredColorScheme: (scheme: string) => scheme,
}));

import { sheetModifiers } from '../sheet-modifiers.ios';

describe('sheetModifiers on iOS', () => {
  it('asks for a dark sheet over a screen that is always dark, and leaves the rest to the phone', () => {
    expect(sheetModifiers(false, false)).toBeUndefined();
    expect(sheetModifiers(true, false)).toEqual(['under the bottom edge']);
    expect(sheetModifiers(false, true)).toEqual(['dark']);
    expect(sheetModifiers(true, true)).toEqual(['under the bottom edge', 'dark']);
  });

  it('gives the same array every time', () => {
    expect(sheetModifiers(false, true)).toBe(sheetModifiers(false, true));
    expect(sheetModifiers(true, true)).toBe(sheetModifiers(true, true));
  });
});
