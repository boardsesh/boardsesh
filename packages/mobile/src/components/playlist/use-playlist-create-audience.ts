import { useCallback, useEffect, useState } from 'react';
import type { PrivacyAudience, PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { usePublicationAudience } from '../privacy/use-publication-audience';

/** What the account's privacy controls offer for a playlist. */
const SOCIAL_PLAYLIST_AUDIENCES = ['public', 'followers', 'only_me'] as const satisfies readonly PrivacyAudience[];
/**
 * Without the privacy controls a playlist is public or private, the same two
 * states as the edit sheet's switch. "Private" sends no audience, so the server
 * stores exactly what that switch and older app builds store.
 */
const LEGACY_PLAYLIST_AUDIENCES = ['public', 'only_me'] as const satisfies readonly PrivacyAudience[];

export type PlaylistCreateAudience = {
  /** The account's privacy settings are still loading; nothing is shown yet. */
  loading: boolean;
  /** Settings are known, so the climber can change the audience. */
  canChange: boolean;
  /** What the playlist will be created as. Without settings that is Only me. */
  audience: PrivacyAudience;
  options: readonly PrivacyAudience[];
  chooseAudience: (next: PrivacyAudience) => void;
  /** A private account confirms before publishing (AudiencePicker's prompt). */
  confirmPublic: boolean;
  /** The account's privacy changed after a choice; the climber chooses again. */
  revisionChanged: boolean;
  /** Sent as `CreatePlaylistInput.privacy`; undefined creates a private playlist. */
  publication: PrivacyPublicationInput | undefined;
  /** The privacy controls flag, for the edit sheet's legacy switch. */
  enabled: boolean;
};

/**
 * The audience a NEW playlist is created with, shared by every create path
 * (Add to playlist → New playlist, and the Discover create sheet) so they all
 * behave the same.
 *
 * The default comes from `usePublicationAudience`, the source every other
 * publication uses: Public, or Approved followers for a private account. The
 * server stores a missing audience as private (that is how older builds keep
 * creating private playlists), so this always sends one when it can. When the
 * account's settings could not be read there is no privacy revision to send,
 * and the honest answer is Only me.
 */
export function usePlaylistCreateAudience(identity: string, active: boolean): PlaylistCreateAudience {
  const { data: settings, isLoading } = usePrivacySettings();
  const privacy = usePublicationAudience(identity, active);
  const [legacyChoice, setLegacyChoice] = useState<{ identity: string; audience: PrivacyAudience } | null>(null);
  useEffect(() => {
    if (!active) {
      setLegacyChoice(null);
    }
  }, [active]);
  const chooseLegacyAudience = useCallback(
    (next: PrivacyAudience) => {
      if (next === 'followers') {
        return;
      }
      setLegacyChoice({ identity, audience: next });
    },
    [identity],
  );

  if (!settings) {
    return {
      loading: isLoading,
      canChange: false,
      audience: 'only_me',
      options: LEGACY_PLAYLIST_AUDIENCES,
      chooseAudience: chooseLegacyAudience,
      confirmPublic: false,
      revisionChanged: false,
      publication: undefined,
      enabled: false,
    };
  }

  if (settings.enabled) {
    return {
      loading: false,
      canChange: true,
      audience: privacy.audience,
      options: SOCIAL_PLAYLIST_AUDIENCES,
      chooseAudience: privacy.chooseAudience,
      confirmPublic: privacy.isPrivate,
      revisionChanged: privacy.revisionChanged,
      publication: privacy.publication,
      enabled: true,
    };
  }

  // The privacy controls are off: no follower audience to offer, so a private
  // account starts on Only me rather than on Approved followers.
  const legacyDefault: PrivacyAudience = settings.isPrivate ? 'only_me' : 'public';
  const audience = legacyChoice?.identity === identity ? legacyChoice.audience : legacyDefault;
  return {
    loading: false,
    canChange: true,
    audience,
    options: LEGACY_PLAYLIST_AUDIENCES,
    chooseAudience: chooseLegacyAudience,
    // Public writes an explicit public choice that outranks a private account,
    // so a private account confirms it here too.
    confirmPublic: settings.isPrivate,
    revisionChanged: false,
    publication: audience === 'public' ? { audience: 'public', privacyRevision: settings.privacyRevision } : undefined,
    enabled: false,
  };
}
