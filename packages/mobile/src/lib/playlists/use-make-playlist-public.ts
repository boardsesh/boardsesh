import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { usePlaylistMutations } from '@boardsesh/playlists-react';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';
import { usePrivacySettings, useSetContentAudience } from '../graphql/hooks/use-privacy';
import { trackPlaylistMadePublic } from '../analytics-playlist';
import { reportHandledError } from '../error-reporting';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';

/** Where the owner said yes: Share on a private playlist, or the "Share it?" card. */
export type MakePlaylistPublicSource = 'share' | 'nudge';

export type MakePublicPlaylist = Pick<Playlist, 'uuid' | 'boardType' | 'isPublic'>;

/**
 * Makes the owner's own playlist public through the same write the edit sheet
 * uses: with the account's privacy controls on, the playlist's content audience
 * (which also sets `isPublic`); with them off, or unreadable, the edit sheet's
 * public switch (`updatePlaylist({ isPublic: true })`).
 *
 * Never silent. Share always asks first ("Make it public to share the link");
 * the card is itself the ask, so it confirms only for a private account, which
 * the rest of the app also asks before anything of theirs goes public.
 *
 * Resolves true once the playlist is public (or already was), false when the
 * owner backed out or the write failed (a toast says so). `Playlist Made
 * Public` fires with the source once the server has taken it.
 */
export function useMakePlaylistPublic(
  playlist: MakePublicPlaylist | null | undefined,
): (source: MakePlaylistPublicSource) => Promise<boolean> {
  const { t } = useTranslation('playlists');
  const confirm = useConfirm();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { data: settings } = usePrivacySettings();
  const setContentAudience = useSetContentAudience();
  const { updatePlaylist } = usePlaylistMutations();
  const writeAudience = setContentAudience.mutateAsync;
  // One answer at a time: a second tap while the dialog or the write is up does nothing.
  const busyRef = useRef(false);

  return useCallback(
    async (source: MakePlaylistPublicSource) => {
      if (!playlist) return false;
      if (playlist.isPublic) return true;
      if (busyRef.current) return false;
      busyRef.current = true;
      try {
        const privateAccount = settings?.isPrivate === true;
        const privateMessage = privateAccount ? t('share.makePublic.privateAccount') : undefined;
        if (source === 'share') {
          const yes = await confirm({
            title: t('share.makePublic.title'),
            message: privateMessage,
            confirmLabel: t('share.makePublic.confirm'),
            cancelLabel: t('share.makePublic.cancel'),
          });
          if (!yes) return false;
        } else if (privateAccount) {
          const yes = await confirm({
            title: t('share.nudge.confirmTitle'),
            message: privateMessage,
            confirmLabel: t('share.nudge.makePublic'),
            cancelLabel: t('share.makePublic.cancel'),
          });
          if (!yes) return false;
        }

        if (settings?.enabled) {
          await writeAudience({
            entityType: 'playlist',
            entityId: playlist.uuid,
            audience: 'public',
            privacyRevision: settings.privacyRevision,
          });
          queryClient.setQueryData<Playlist | null>(['playlist', playlist.uuid], (prev) =>
            prev ? { ...prev, isPublic: true } : prev,
          );
          queryClient.setQueryData<Playlist[]>(['userPlaylists'], (prev) =>
            prev?.map((entry) => (entry.uuid === playlist.uuid ? { ...entry, isPublic: true } : entry)),
          );
        } else {
          const updated = await updatePlaylist({ playlistId: playlist.uuid, isPublic: true });
          // The server's answer, as the edit sheet keeps it, minus the detail-only
          // fields the update does not select.
          queryClient.setQueryData<Playlist | null>(['playlist', playlist.uuid], (prev) =>
            prev ? { ...prev, ...updated } : updated,
          );
          queryClient.setQueryData<Playlist[]>(['userPlaylists'], (prev) =>
            prev?.map((entry) => (entry.uuid === updated.uuid || entry.id === updated.id ? updated : entry)),
          );
          if (!updated.isPublic) throw new Error('The playlist is still private.');
        }
        trackPlaylistMadePublic(source, playlist.boardType);
        return true;
      } catch (error: unknown) {
        reportHandledError(error, { tags: { source: 'playlist', op: 'make-public' } });
        showToast(t('share.makePublic.failed'), 'error');
        return false;
      } finally {
        busyRef.current = false;
      }
    },
    [playlist, settings, t, confirm, writeAudience, updatePlaylist, queryClient, showToast],
  );
}
