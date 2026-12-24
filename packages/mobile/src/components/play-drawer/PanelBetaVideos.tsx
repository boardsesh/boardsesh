import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AddVideoButton } from '../climb-videos/AddVideoButton';
import { useAddVideo } from '../climb-videos/use-add-video';
import { useBetaVideos } from '../climb-videos/use-beta-videos';
import { useVideoNews } from '../climb-videos/use-video-news';
import { Text } from '../Text';
import { BetaVideosSection } from './BetaVideosSection';
import type { PlayerSidePanelClimb } from './play-drawer-types';

type PanelBetaVideosProps = {
  displayed: PlayerSidePanelClimb;
  onOpenClimberProfile: ((userId: string) => void) | undefined;
};

/** The Beta segment beside the board. Its + is only there for whoever can post a video here. */
export function PanelBetaVideos({ displayed, onOpenClimberProfile }: PanelBetaVideosProps) {
  const { t } = useTranslation('session');
  const { t: video } = useTranslation('video');
  const { systemColors } = useTheme();
  const { climb, boardName, layoutId, sizeId, setIds, angle, isMirrored } = displayed;
  const board = { boardName, layoutId, sizeId, setIds, angle };
  const addVideo = useAddVideo(climb, board, isMirrored);
  useVideoNews(climb.uuid, useBetaVideos(boardName, climb.uuid));
  return (
    <>
      {addVideo ? (
        <View style={styles.header}>
          <Text variant="headline" color={systemColors.label} style={styles.title} accessibilityRole="header">
            {t('mobile.betaVideos.title')}
          </Text>
          <AddVideoButton label={video('offer.addVideo')} isPicking={addVideo.isPicking} onPress={addVideo.press} />
        </View>
      ) : null}
      <BetaVideosSection {...board} climb={climb} isMirrored={isMirrored} onOpenClimberProfile={onOpenClimberProfile} />
    </>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 44 },
  title: { flex: 1 },
});
