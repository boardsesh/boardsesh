import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../analytics', () => ({ track: analytics.track }));

import { trackSessionInviteShared, trackSessionInviteSheetOpened } from '../session-invite-analytics';

beforeEach(() => {
  analytics.track.mockClear();
});

describe('session invite analytics', () => {
  it('counts the sheet being opened, per session', () => {
    trackSessionInviteSheetOpened('session-1');

    expect(analytics.track).toHaveBeenCalledWith('Session Invite Sheet Opened', { sessionId: 'session-1' });
  });

  it('counts a copied link as a share with its method', () => {
    trackSessionInviteShared('session-1', 'copied');

    expect(analytics.track).toHaveBeenCalledWith('Session Invite Shared', {
      sessionId: 'session-1',
      method: 'copy_link',
    });
  });

  it('names the app the link went to when iOS reports it', () => {
    trackSessionInviteShared('session-1', 'shared', 'net.whatsapp.WhatsApp.ShareExtension');

    expect(analytics.track).toHaveBeenCalledWith('Session Invite Shared', {
      sessionId: 'session-1',
      method: 'system_share',
      shareTarget: 'net.whatsapp.WhatsApp.ShareExtension',
    });
  });

  it('sends no share target when the platform reports none (Android)', () => {
    trackSessionInviteShared('session-1', 'shared');

    expect(analytics.track).toHaveBeenCalledWith('Session Invite Shared', {
      sessionId: 'session-1',
      method: 'system_share',
    });
  });
});
