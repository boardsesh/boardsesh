import { describe, expect, it } from 'vitest';
import { legacyLogbookRouteTarget, legacyProfileTabTarget } from '../legacy-profile-link';

const ME = { known: true, id: 'me' };
const RESTORING = { known: false, id: undefined };
const SIGNED_OUT = { known: true, id: undefined };

describe('legacyProfileTabTarget', () => {
  it.each([undefined, 'progress', 'nonsense', ['logbook', 'sessions']])('keeps %o on the top of the Profile', (tab) => {
    expect(legacyProfileTabTarget(tab, ME)).toEqual({ kind: 'top' });
  });

  it('pushes Sessions over the Profile in its own tab', () => {
    expect(legacyProfileTabTarget('sessions', ME)).toEqual({
      kind: 'push',
      href: { pathname: '/(tabs)/profile/sessions' },
    });
  });

  it.each(['climbs', 'created'])('sends %s to My climbs, on Published', (tab) => {
    expect(legacyProfileTabTarget(tab, ME)).toEqual({
      kind: 'navigate',
      href: {
        pathname: '/(tabs)/discover/smart/[type]',
        params: { type: 'CREATED_CLIMBS', source: 'other', segment: 'published' },
      },
    });
  });

  it('pushes your Logbook screen as a deep link', () => {
    expect(legacyProfileTabTarget('logbook', ME)).toEqual({
      kind: 'push',
      href: { pathname: '/(tabs)/profile/users/[userId]/logbook', params: { userId: 'me', source: 'deep_link' } },
    });
  });

  it('pushes your followers', () => {
    expect(legacyProfileTabTarget('social', ME)).toEqual({
      kind: 'push',
      href: { pathname: '/(tabs)/profile/users/connections', params: { userId: 'me', mode: 'followers' } },
    });
  });

  it('waits for the viewer before a link that needs their id, and stays on top without one', () => {
    expect(legacyProfileTabTarget('logbook', RESTORING)).toEqual({ kind: 'wait' });
    expect(legacyProfileTabTarget('social', RESTORING)).toEqual({ kind: 'wait' });
    expect(legacyProfileTabTarget('logbook', SIGNED_OUT)).toEqual({ kind: 'top' });
    // Sessions and My climbs need no id, so they never wait.
    expect(legacyProfileTabTarget('sessions', RESTORING).kind).toBe('push');
  });
});

describe('legacyLogbookRouteTarget', () => {
  it('keeps the scope the old link named and drops anything else', () => {
    const target = legacyLogbookRouteTarget(
      { period: 'month', month: '2026-11', boardType: 'kilter', layoutId: '8', year: ['2025', '2026'] },
      ME,
    );
    expect(target).toEqual({
      kind: 'push',
      href: {
        pathname: '/(tabs)/profile/users/[userId]/logbook',
        params: {
          userId: 'me',
          source: 'deep_link',
          period: 'month',
          month: '2026-11',
          boardType: 'kilter',
          layoutId: '8',
        },
      },
    });
  });

  it('waits while the viewer is read, and goes to the Profile without one', () => {
    expect(legacyLogbookRouteTarget({}, RESTORING)).toEqual({ kind: 'wait' });
    expect(legacyLogbookRouteTarget({}, SIGNED_OUT)).toEqual({ kind: 'top' });
  });
});
