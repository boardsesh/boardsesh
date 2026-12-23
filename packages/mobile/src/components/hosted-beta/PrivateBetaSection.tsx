import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useQuery } from '@tanstack/react-query';
import { HOSTED_BETA_ENABLED, type HostedBetaTarget } from '@boardsesh/graphql/operations/hosted-beta';
import { useAuth } from '../../providers/auth-provider';
import { getHttpClient } from '../../lib/graphql/client';
import { captureAuthCredentialGeneration, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';

// An older OTA client can receive the rollout flag without linking ExpoVideo.
// Import the native player only after both capability checks pass.
const PrivateBetaClips = lazy(() => import('./PrivateBetaClips'));

export type PrivateBetaProps = {
  target: HostedBetaTarget;
  onUploading: (busy: boolean) => void;
};

export default function PrivateBetaSection({ target, onUploading }: PrivateBetaProps) {
  const [supportsPlayback] = useState(() => requireOptionalNativeModule('ExpoVideo') != null);
  const { isAuthenticated, isLoading } = useAuth();
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  const enabled = supportsPlayback && isAuthenticated && !isLoading;
  const gate = useQuery({
    queryKey: ['hostedBetaEnabled', generation],
    queryFn: () => getHttpClient().request<{ hostedBetaEnabled: boolean }>(HOSTED_BETA_ENABLED),
    enabled,
    retry: false,
    gcTime: 0,
  });
  if (!enabled || !gate.isSuccess || !gate.data.hostedBetaEnabled) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <PrivateBetaClips
        key={JSON.stringify([generation, target.boardName, target.climbUuid, target.angle, target.isMirror])}
        generation={generation}
        target={target}
        onUploading={onUploading}
      />
    </Suspense>
  );
}
