import { useCallback, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { CollapsibleSection } from '../CollapsibleSection';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { videoPostTarget } from '../video-post/video-post-target';
import { useVideoPosting } from '../video-post/video-posting';
import { BetaVideosSection } from './BetaVideosSection';

type BetaVideosCardProps = Pick<
  ComponentProps<typeof CollapsibleSection>,
  'summary' | 'defaultExpanded' | 'persistKey' | 'onHeaderLayout' | 'onToggle'
> &
  BoardConfig & {
    climb: Climb;
    isMirrored: boolean;
    readyToRender: boolean;
    /** Opens the sheet to share beta. No + without it. */
    onAdd: (() => void) | undefined;
  };

/** Beta Videos under the player. + goes straight to the phone's picker for whoever can post a video here. */
export function BetaVideosCard({
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  isMirrored,
  readyToRender,
  onAdd,
  ...section
}: BetaVideosCardProps) {
  const { t } = useTranslation('session');
  const { t: video } = useTranslation('video');
  const { brandColors, systemColors } = useTheme();
  const posting = useVideoPosting();
  const press = useCallback(() => {
    void Haptics.selectionAsync();
    if (posting) {
      posting.pick(videoPostTarget(climb, { boardName, layoutId, sizeId, setIds, angle }, isMirrored));
    } else {
      onAdd?.();
    }
  }, [posting, climb, boardName, layoutId, sizeId, setIds, angle, isMirrored, onAdd]);
  const picking = posting?.picking === true;
  return (
    <CollapsibleSection
      title={t('mobile.betaVideos.title')}
      {...section}
      headerAction={
        onAdd ? (
          <PressableSurface
            onPress={press}
            disabled={picking}
            accessibilityRole="button"
            accessibilityLabel={posting ? video('offer.addVideo') : t('mobile.betaVideos.addButton')}
            hitSlop={8}
            style={({ pressed }) => [styles.addButton, pressed && { backgroundColor: `${brandColors.primary}1A` }]}
          >
            {picking ? <ActivityIndicator size="small" /> : <Icon name="add" size={22} color={systemColors.accent} />}
          </PressableSurface>
        ) : undefined
      }
    >
      {readyToRender && <BetaVideosSection climb={climb} boardName={boardName} angle={angle} />}
    </CollapsibleSection>
  );
}

const styles = StyleSheet.create({
  addButton: {
    width: 32,
    height: 32,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
