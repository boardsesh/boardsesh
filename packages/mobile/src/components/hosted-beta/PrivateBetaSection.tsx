import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { HOSTED_BETA_ENABLED, type HostedBetaTarget } from '@boardsesh/graphql/operations/hosted-beta';
import { useAuth } from '../../providers/auth-provider';
import { getHttpClient } from '../../lib/graphql/client';
import { captureAuthCredentialGeneration, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { Button } from '../Button';
import { Text } from '../Text';

// An older OTA client can receive the rollout flag without linking ExpoVideo.
// Import the native player only after both capability checks pass.
const PrivateBetaClips = lazy(() => import('./PrivateBetaClips'));

export type UploadState = 'idle' | 'uploading' | 'paused';
export type PrivateBetaProps = {
  target: HostedBetaTarget;
  onUploadChange: (state: UploadState) => void;
};

type Props = PrivateBetaProps & { launcher?: { disabled: boolean; onOpen: () => void } };

export default function PrivateBetaSection({ target, onUploadChange, launcher }: Props) {
  const { t } = useTranslation('session');
  const [supportsPlayback] = useState(() => requireOptionalNativeModule('ExpoVideo') != null);
  const { isAuthenticated, isLoading } = useAuth();
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  const enabled = supportsPlayback && isAuthenticated && !isLoading;
  const gate = useQuery({
    queryKey: ['hostedBetaEnabled', generation],
    queryFn: () => getHttpClient().request<{ hostedBetaEnabled: boolean }>(HOSTED_BETA_ENABLED),
    enabled,
    retry: false,
    // The backend checks each request. A background refresh while offline
    // would otherwise unmount the list and destroy the resumable file.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  if (!enabled || !gate.isSuccess || !gate.data.hostedBetaEnabled) {
    if (launcher) {
      return null;
    }
    if (enabled && gate.isPending) {
      return <ActivityIndicator />;
    }
    // The parent still offers Back when access changes after opening the list.
    return (
      <>
        <Text accessibilityRole="alert" variant="footnote">
          {t('mobile.betaVideos.errorTitle')}
        </Text>
        {enabled && gate.isError && (
          <Button variant="outlined" title={t('mobile.betaVideos.retry')} onPress={() => void gate.refetch()} />
        )}
      </>
    );
  }
  if (launcher) {
    return (
      <Button
        title={t('mobile.hostedBeta.title')}
        variant="outlined"
        ignoreContainerSafeArea
        disabled={launcher.disabled}
        onPress={launcher.onOpen}
      />
    );
  }
  return (
    <Suspense fallback={<ActivityIndicator />}>
      <PrivateBetaClips
        key={JSON.stringify([generation, target.boardName, target.climbUuid, target.angle, target.isMirror])}
        generation={generation}
        target={target}
        onUploadChange={onUploadChange}
      />
    </Suspense>
  );
}
