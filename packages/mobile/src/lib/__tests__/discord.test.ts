import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ OS: 'ios', openURL: vi.fn() }));
const browser = vi.hoisted(() => ({ openBrowserAsync: vi.fn() }));
const reportError = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Platform: native, Linking: native }));
vi.mock('expo-web-browser', () => browser);
vi.mock('../error-reporting', () => ({ reportError }));

import { DISCORD_INVITE_URL, openDiscordInvite } from '../discord';

describe('Join Discord', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    native.OS = 'ios';
  });

  it('lets iOS open the invite without presenting a browser over a closing sheet', async () => {
    await openDiscordInvite('user-drawer');
    expect(native.openURL).toHaveBeenCalledExactlyOnceWith(DISCORD_INVITE_URL);
    expect(browser.openBrowserAsync).not.toHaveBeenCalled();
  });

  it('tries the existing browser once if iOS rejects the handoff', async () => {
    native.openURL.mockRejectedValueOnce(new Error('Cannot open link'));
    await openDiscordInvite('login');
    expect(browser.openBrowserAsync).toHaveBeenCalledExactlyOnceWith(DISCORD_INVITE_URL);
    expect(reportError).not.toHaveBeenCalled();
  });

  it.each(['android', 'web'])('keeps the existing browser on %s', async (platform) => {
    native.OS = platform;
    await openDiscordInvite('acknowledgements');
    expect(native.openURL).not.toHaveBeenCalled();
    expect(browser.openBrowserAsync).toHaveBeenCalledExactlyOnceWith(DISCORD_INVITE_URL);
  });

  it('reports a failed fallback with the original source', async () => {
    const error = new Error('No browser');
    native.openURL.mockRejectedValueOnce(new Error('Cannot open link'));
    browser.openBrowserAsync.mockRejectedValueOnce(error);
    await openDiscordInvite('about');
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, { tags: { source: 'about' } });
  });
});
