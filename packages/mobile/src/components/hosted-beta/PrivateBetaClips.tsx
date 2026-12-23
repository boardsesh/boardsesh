import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  DELETE_HOSTED_BETA_VIDEO,
  HOSTED_BETA_VIDEOS,
  MY_HOSTED_BETA_VIDEOS,
  type HostedBetaVideo,
} from '@boardsesh/graphql/operations/hosted-beta';
import { useConfirm } from '../../providers/dialog-provider';
import { useTheme } from '../../providers/theme-provider';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { getHttpClient } from '../../lib/graphql/client';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';
import type { PrivateBetaProps } from './PrivateBetaSection';
import { PrivateBetaPlayer } from './PrivateBetaPlayer';
import { useClipUpload } from './use-clip-upload';

type Props = PrivateBetaProps & { generation: number };

export default function PrivateBetaClips({ generation, target, onUploading }: Props) {
  const { t, i18n } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const confirm = useConfirm();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { boardName, climbUuid } = target;
  const clips = useQuery({
    queryKey: managing ? ['myHostedBetaVideos', generation] : ['hostedBetaVideos', generation, boardName, climbUuid],
    queryFn: async () => {
      if (managing) {
        const result = await getHttpClient().request<{ myHostedBetaVideos: HostedBetaVideo[] }>(MY_HOSTED_BETA_VIDEOS);
        return result.myHostedBetaVideos;
      }
      const result = await getHttpClient().request<{ hostedBetaVideos: HostedBetaVideo[] }>(HOSTED_BETA_VIDEOS, {
        boardName,
        climbUuid,
      });
      return result.hostedBetaVideos;
    },
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      !managing && state.data?.some((clip) => clip.status === 'PROCESSING') ? 5000 : false,
  });
  const upload = useClipUpload({ generation, target, onUploading, refresh: () => void clips.refetch() });
  const { pausedId, clearPending } = upload;
  const busy = deleting || upload.progress !== null;
  // The list from before a failed PUT can still look empty while refetching.
  // Never let a new selection discard the only resumable copy during that gap.
  const reconciling = !!pausedId && clips.fetchStatus !== 'idle';
  const hasPending = reconciling || clips.data?.some((clip) => clip.status === 'UPLOADING');
  const mirror = t('mobile.hostedBeta.mirror');
  useEffect(() => {
    // The server may have accepted finish even if the response was lost.
    // Once confirmed, release the local recording and its stale retry error.
    if (!busy && pausedId && clips.data?.some((clip) => clip.id === pausedId && clip.status !== 'UPLOADING')) {
      clearPending();
    }
  }, [busy, pausedId, clips.data, clearPending]);

  async function removeClip(id: string, label: string) {
    setDeleteError(false);
    setDeleting(true);
    try {
      const accepted = await confirm({
        title: t('mobile.hostedBeta.deleteTitle'),
        message: label + '\n\n' + t('mobile.hostedBeta.deleteBody'),
        confirmLabel: common('actions.delete'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
      if (!accepted || !mounted.current || !isAuthCredentialGenerationCurrent(generation)) {
        return;
      }
      setPlayingId(null);
      const { deleteHostedBetaVideo } = await getHttpClient().request<{ deleteHostedBetaVideo: boolean }>(
        DELETE_HOSTED_BETA_VIDEO,
        { id },
      );
      if (!deleteHostedBetaVideo) {
        throw new Error('Video deletion failed');
      }
      if (pausedId === id) {
        clearPending();
      }
      upload.dismissError();
      if (mounted.current && isAuthCredentialGenerationCurrent(generation)) {
        await clips.refetch();
      }
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <View style={styles.section}>
        <Text variant="headline" accessibilityRole="header">
          {t('mobile.hostedBeta.title')}
        </Text>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {managing ? t('mobile.hostedBeta.manageHint') : t('mobile.hostedBeta.hint')}
        </Text>
        <Button
          title={managing ? t('mobile.hostedBeta.backToClimb') : t('mobile.hostedBeta.manage')}
          variant="text"
          disabled={busy}
          onPress={() => {
            setPlayingId(null);
            setDeleteError(false);
            setManaging(!managing);
          }}
        />
        {(clips.isPending || reconciling) && <ActivityIndicator />}
        {managing && clips.data?.length === 0 && <Text variant="footnote">{t('mobile.hostedBeta.empty')}</Text>}
        {clips.isError && (
          <>
            <Text variant="footnote" accessibilityRole="alert">
              {t('mobile.betaVideos.errorTitle')}
            </Text>
            <Button title={common('actions.retry')} variant="outlined" onPress={() => void clips.refetch()} />
          </>
        )}
        {upload.progress !== null && (
          <>
            <Text variant="subheadline" accessibilityLiveRegion="polite">
              {t('mobile.hostedBeta.progress', { percent: upload.progress })}
            </Text>
            {upload.progress < 100 && (
              <Button variant="text" title={t('mobile.hostedBeta.pause')} onPress={upload.pause} />
            )}
          </>
        )}
        {!managing && upload.progress === null && clips.isSuccess && !hasPending && (
          <Button
            variant="outlined"
            title={t('mobile.hostedBeta.choose')}
            disabled={busy}
            ignoreContainerSafeArea
            onPress={() => {
              setPlayingId(null);
              void upload.start();
            }}
          />
        )}
        {((!managing && upload.error) || deleteError) && (
          <Text variant="footnote" color={brandColors.error} accessibilityRole="alert">
            {deleteError ? t('mobile.hostedBeta.deleteError') : upload.error}
          </Text>
        )}
        {clips.data?.map((clip) => {
          const canPlay = !managing && clip.status === 'READY';
          const playing = canPlay && playingId === clip.id;
          const size = (clip.bytes / (1024 * 1024)).toLocaleString(i18n.language, { maximumFractionDigits: 2 });
          const label = [
            new Date(clip.createdAt).toLocaleString(i18n.language),
            `${clip.angle}°`,
            clip.isMirror && mirror,
            t('mobile.hostedBeta.size', { size }),
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <View key={clip.id} style={[styles.clip, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
              <Text variant="subheadline">{label}</Text>
              {clip.status === 'PROCESSING' && <Text variant="footnote">{t('mobile.hostedBeta.processing')}</Text>}
              {clip.status === 'FAILED' && <Text variant="footnote">{t('mobile.hostedBeta.failed')}</Text>}
              {managing && clip.status === 'UPLOADING' && (
                <Text variant="footnote">{t('mobile.hostedBeta.incomplete')}</Text>
              )}
              {!managing &&
                clip.status === 'UPLOADING' &&
                !busy &&
                (clip.id === pausedId ? (
                  <Button title={t('mobile.hostedBeta.resume')} onPress={() => void upload.start(clip.id)} />
                ) : (
                  <Text variant="footnote">{t('mobile.hostedBeta.abandoned')}</Text>
                ))}
              {playing && <PrivateBetaPlayer id={clip.id} generation={generation} />}
              <View style={styles.actions}>
                {canPlay && (
                  <Button
                    variant="outlined"
                    title={playing ? common('actions.close') : t('mobile.hostedBeta.play')}
                    disabled={busy}
                    onPress={() => setPlayingId(playing ? null : clip.id)}
                  />
                )}
                <Button
                  variant="text"
                  role="destructive"
                  title={common('actions.delete')}
                  accessibilityLabel={`${common('actions.delete')} · ${label}`}
                  disabled={busy}
                  onPress={() => void removeClip(clip.id, label)}
                />
              </View>
            </View>
          );
        })}
      </View>
      <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing[2] },
  clip: { padding: spacing[3], gap: spacing[2], borderRadius: borderRadius.lg },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  divider: { height: StyleSheet.hairlineWidth },
});
