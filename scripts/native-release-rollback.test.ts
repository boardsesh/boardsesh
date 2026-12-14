import { describe, expect, it } from 'vitest';
import { activeNativeStampSha, EXPIRED_NATIVE_STAMP } from './lib/native-release.ts';

describe('expired 2.8.4 native build', () => {
  it('selects the accepted stamp only for the exact rollback', () => {
    expect(activeNativeStampSha(EXPIRED_NATIVE_STAMP, () => '2.8.3')).toBe('c83ff447f3e385053f91ad93a5698907e098f1db');
    expect(activeNativeStampSha(EXPIRED_NATIVE_STAMP, () => '2.8.4')).toBe(EXPIRED_NATIVE_STAMP);
    const later = 'a'.repeat(40);
    expect(activeNativeStampSha(later, () => '2.8.3')).toBe(later);
  });
});
