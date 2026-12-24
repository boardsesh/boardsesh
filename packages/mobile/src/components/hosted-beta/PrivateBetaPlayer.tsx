import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useVideoPlayer, VideoView } from 'expo-video';
import { HOSTED_BETA_PLAYBACK } from '@boardsesh/graphql/operations/hosted-beta';
import { getHttpClient } from '../../lib/graphql/client';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { Button } from '../Button';
import { Text } from '../Text';

export function PrivateBetaPlayer({ id, generation }: { id: string; generation: number }) {
  const { t } = useTranslation('session');
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    // A signed URL belongs only to this player. Never put it in React Query,
    // persistent storage or analytics. Retry requests a fresh short-lived URL.
    void getHttpClient()
      .request<{ hostedBetaPlayback: { url: string } }>(HOSTED_BETA_PLAYBACK, { id })
      .then(({ hostedBetaPlayback }) => {
        if (active && isAuthCredentialGenerationCurrent(generation)) {
          setUrl(hostedBetaPlayback.url);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [id, generation, revision]);

  if (failed) {
    return (
      <>
        <Text variant="footnote" accessibilityRole="alert">
          {t('mobile.hostedBeta.playbackError')}
        </Text>
        <Button
          variant="outlined"
          title={t('mobile.betaVideos.retry')}
          onPress={() => {
            setFailed(false);
            setUrl(null);
            setRevision(revision + 1);
          }}
        />
      </>
    );
  }
  return url ? <NativePlayer url={url} onError={setFailed} /> : <ActivityIndicator />;
}

function NativePlayer({ url, onError }: { url: string; onError: (failed: boolean) => void }) {
  const player = useVideoPlayer({ uri: url, contentType: 'hls', useCaching: false }, (instance) => {
    instance.muted = true;
    instance.play();
  });
  useEffect(() => {
    const listener = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') {
        onError(true);
      }
    });
    if (player.status === 'error') {
      onError(true);
    }
    return () => listener.remove();
  }, [onError, player]);

  return <VideoView style={styles.video} player={player} contentFit="contain" nativeControls />;
}

const styles = StyleSheet.create({
  video: { width: '100%', height: 340 },
});
