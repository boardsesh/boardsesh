// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { clearInvitation, invitationFor, subscribeToInvitation } from '../invitation.web';

describe('invitation from the desktop homepage', () => {
  it('accepts the referral cookie and clears it across listeners when dismissed', async () => {
    document.cookie = 'bse_ref=CrimpCrew; Path=/';
    expect(await invitationFor('new-user')).toBe('crimpcrew');
    expect(document.cookie).not.toContain('bse_ref=');
    expect(await invitationFor('second-user')).toBeNull();
    clearInvitation('second-user');
    const listener = vi.fn();
    const stop = subscribeToInvitation(listener);
    expect(await invitationFor('new-user')).toBe('crimpcrew');
    clearInvitation('new-user');
    expect(listener).toHaveBeenCalledOnce();
    expect(await invitationFor('new-user')).toBeNull();
    stop();
  });
  it('ignores a cookie with a path instead of a name', async () => {
    document.cookie = 'bse_ref=maya/invite; Path=/';
    expect(await invitationFor('new-user')).toBeNull();
    document.cookie = 'bse_ref=; Path=/; Max-Age=0';
  });
});
