import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearInvitation, invitationFor, recordReferralUrl } from '../invitation';
import { consumePlayInvite, installInvite, stripReferralName } from '../play';

const fixture = vi.hoisted(() => ({
  stored: new Map<string, unknown>(),
  read: vi.fn(),
  allowed: false,
}));
vi.mock('../../consent-state', () => ({ isAttributionAuthorityGranted: () => fixture.allowed }));
vi.mock('../../preference-store', () => ({
  setPreference: (key: string, entry: unknown) => fixture.stored.set(key, entry),
  removePreference: (key: string) => fixture.stored.delete(key),
  getPreference: async (key: string) => {
    fixture.read(key);
    return fixture.stored.get(key) ?? null;
  },
}));

beforeEach(async () => {
  clearInvitation('new-account');
  await invitationFor('test');
  fixture.stored.clear();
  fixture.read.mockClear();
  fixture.allowed = false;
});

describe('referral invitations', () => {
  it('accepts dedicated links only and keeps the last tap through sign-in without analytics', async () => {
    expect(recordReferralUrl('https://www.boardsesh.com/r/firstOne')).toBe(true);
    expect(recordReferralUrl('https://bse.sh/r/Maya?igsh=tracking#ignored')).toBe(true);
    expect(recordReferralUrl('https://www.boardsesh.com/r/Maya/')).toBe(true);
    expect(recordReferralUrl('https://bse.sh/c/12345678')).toBe(false);
    expect(await invitationFor('new-account')).toBe('maya');
    expect(await invitationFor('other-account')).toBeNull();
    clearInvitation('other-account');
    expect(await invitationFor('new-account')).toBe('maya');
    expect(JSON.stringify([...fixture.stored.values()])).not.toContain('tracking');
    clearInvitation('new-account');
    expect(await invitationFor('new-account')).toBeNull();
  });

  it.each([
    'http://bse.sh/r/maya',
    'https://bse.sh.evil/r/maya',
    'https://www.boardsesh.com.evil/r/maya',
    'https://www.boardsesh.com/c/maya',
    'https://www.boardsesh.com/r/other/name',
    'https://bse.sh/r/maya/route',
    'https://bse.sh/r/a%2Fb',
    'https://bse.sh/c/maya',
    'https://bse.sh/r/' + 'x'.repeat(33),
  ])('rejects %s', (url) => {
    expect(recordReferralUrl(url)).toBe(false);
  });

  it('does not restore an old invitation from storage', async () => {
    fixture.stored.set('pendingReferralLink', { name: 'maya', receivedAt: Date.now() - 86_400_000 });
    expect(await invitationFor('new-account')).toBeNull();
  });

  it('reserves late Play responses for the first eligible account and persists consumption', async () => {
    fixture.allowed = true;
    expect(await installInvite('first')).toBeNull();
    fixture.stored.set('installReferrerResult', {
      installReferrer: 'bse_ref=maya',
      installBeginTimestampSeconds: Math.floor(Date.now() / 1000),
    });
    await consumePlayInvite('other');
    expect(await installInvite('other')).toBeNull();
    expect(await installInvite('first')).toBe('maya');
    await consumePlayInvite('first');
    expect(await installInvite('first')).toBeNull();
    expect(await installInvite('other')).toBeNull();
  });

  it('prevents two eligible accounts from racing to bind an install', async () => {
    fixture.allowed = true;
    fixture.stored.set('installReferrerResult', {
      installReferrer: 'bse_ref=maya',
      installBeginTimestampSeconds: Math.floor(Date.now() / 1000),
    });
    expect(await Promise.all([installInvite('one'), installInvite('two')])).toEqual(['maya', null]);
  });

  it('can dismiss before Play responds without accessing attribution data', async () => {
    await consumePlayInvite('first');
    expect(fixture.read).not.toHaveBeenCalledWith('installReferrerResult');
    fixture.allowed = true;
    fixture.stored.set('installReferrerResult', {
      installReferrer: 'bse_ref=maya',
      installBeginTimestampSeconds: Math.floor(Date.now() / 1000),
    });
    expect(await installInvite('first')).toBeNull();
    expect(await installInvite('second')).toBeNull();
  });

  it('reads no Play data before permission and ignores stale or ambiguous invites', async () => {
    const recent = {
      installReferrer: 'utm_source=instagram&bse_ref=maya',
      installBeginTimestampSeconds: Math.floor(Date.now() / 1000),
    };
    fixture.stored.set('installReferrerResult', recent);
    expect(await installInvite('first')).toBeNull();
    expect(fixture.read).not.toHaveBeenCalled();
    fixture.allowed = true;
    expect(await installInvite('first')).toBe('maya');
    fixture.stored.set('installReferrerResult', { ...recent, installReferrer: 'bse_ref=maya&bse_ref=alex' });
    expect(await installInvite('first')).toBeNull();
    fixture.stored.set('installReferrerResult', {
      ...recent,
      installBeginTimestampSeconds: recent.installBeginTimestampSeconds - 86_400,
    });
    expect(await installInvite('first')).toBeNull();
    expect(stripReferralName(recent.installReferrer)).toBe('utm_source=instagram');
    expect(stripReferralName('utm_campaign=a%20b')).toBe('utm_campaign=a%20b');
  });
});
