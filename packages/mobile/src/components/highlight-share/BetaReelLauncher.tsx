import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { isInstagramAvailable } from '../../lib/instagram-share';
import { Button } from '../Button';
import HighlightShareSheet from './HighlightShareSheet';

type Props = {
  target: ClimbHighlight;
  climbFrames: string;
  caption: string;
  parentSheetId: string;
  fallback: ReactNode;
  disabled: boolean;
  actionVariant: 'filled' | 'outlined';
};

/** Present inside Add Beta so Back restores the same form, including a partially entered link. */
export default function BetaReelLauncher({
  target,
  climbFrames,
  caption,
  parentSheetId,
  fallback,
  disabled,
  actionVariant,
}: Props) {
  const { t } = useTranslation('session');
  const [available, setAvailable] = useState<boolean>();
  const [generation, setGeneration] = useState<number>();

  useEffect(() => {
    void isInstagramAvailable('reel').then(setAvailable);
  }, []);

  if (available === undefined) {
    return <ActivityIndicator />;
  }
  if (!available) {
    return fallback;
  }

  return (
    <>
      <Button
        title={t('mobile.betaVideos.reelTitle')}
        icon="instagram"
        variant={actionVariant}
        size="large"
        ignoreContainerSafeArea
        disabled={disabled || generation !== undefined}
        onPress={() => setGeneration(captureAuthCredentialGeneration())}
      />
      {generation !== undefined && (
        <HighlightShareSheet
          request={{ target, climbFrames, reelCaption: caption }}
          betaParentId={parentSheetId}
          generation={generation}
          onFinish={() => setGeneration(undefined)}
        />
      )}
    </>
  );
}
