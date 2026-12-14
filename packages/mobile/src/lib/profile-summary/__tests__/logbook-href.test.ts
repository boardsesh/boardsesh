import { describe, expect, it } from 'vitest';
import { profileLogbookHref } from '../logbook-href';

describe('profileLogbookHref', () => {
  it('opens your own logbook, with or without a month, on the screen this build has', () => {
    expect(profileLogbookHref({ userId: 'me', own: true })).toBe('/profile/logbook');
    // The month is not sent until the logbook screen takes a scope (#8706).
    expect(profileLogbookHref({ userId: 'me', own: true, month: '2026-11' })).toBe('/profile/logbook');
  });

  it("has nowhere to go for someone else's logbook, so the owner route never opens it", () => {
    expect(profileLogbookHref({ userId: 'climber-2', own: false })).toBeNull();
    expect(profileLogbookHref({ userId: 'climber-2', own: false, month: '2026-11' })).toBeNull();
  });
});
