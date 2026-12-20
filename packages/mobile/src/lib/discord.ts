import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';
import { reportError } from './error-reporting';

export const DISCORD_INVITE_URL = 'https://discord.gg/YXA8GsXfQK';

type DiscordInviteSource = 'about' | 'user-drawer' | 'acknowledgements' | 'login';

export async function openDiscordInvite(source: DiscordInviteSource): Promise<void> {
  if (Platform.OS === 'ios') {
    // Hand the HTTPS invite to Discord or the default browser without
    // presenting a second view controller while the account sheet closes.
    try {
      await Linking.openURL(DISCORD_INVITE_URL);
      return;
    } catch {
      // If iOS refuses the handoff, keep the in-app browser as a fallback.
    }
  }
  try {
    await WebBrowser.openBrowserAsync(DISCORD_INVITE_URL);
  } catch (error) {
    reportError(error, { tags: { source } });
  }
}
