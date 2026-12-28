import { StyleSheet, View } from 'react-native';
import type { Climb } from '@boardsesh/queue';
import type { StoryModule } from '../../dev/stories/types';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import { useTheme } from '../../providers/theme-provider';
import { MATERIAL_MINI_PLAYER_CARD_HEIGHT } from '../../theme/layout';
import { borderRadius, spacing } from '../../theme/tokens';
import { AccessoryClimbLabel } from './AccessoryClimbLabel';

const climb = {
  uuid: 'story-mini-player',
  name: 'Jumping the shark gym',
  frames: '',
  difficulty: 'V4',
} as unknown as Climb;

/** The label in the Android card's fixed height, where text past its cap would be cut. */
function MiniPlayerLabel() {
  const { systemColors } = useTheme();
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Name over byline, in the bar&apos;s height</StoryPageLabel>
      <View style={[styles.card, { backgroundColor: systemColors.fill }]}>
        <AccessoryClimbLabel
          climb={climb}
          labelColor={systemColors.label}
          bylineColor={systemColors.secondaryLabel}
          byline="V4 · 7.7k sends"
          thumbnailSize={null}
          boardConfig={null}
          connectionBadge={null}
          nameVariant="subheadline"
        />
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'MiniPlayer label',
  stories: {
    card: { name: 'In the Android card', layout: 'fullscreen', render: () => <MiniPlayerLabel /> },
  },
};
export default stories;

const styles = StyleSheet.create({
  card: {
    height: MATERIAL_MINI_PLAYER_CARD_HEIGHT,
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing[3],
  },
});
