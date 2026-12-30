// Videos that stay in the climber's own photos and can't play, without an archive or the phone's photos.
import { ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StoryModule } from '../../dev/stories/types';
import type { Trouble } from '../../lib/attempts/cant-play';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CantPlayView } from './CantPlay';

const noop = () => {};
/** Half of the reasons at a time, because all of them don't fit on one screen. */
function Reasons({ reasons, notice = null }: { reasons: readonly Trouble[]; notice?: string | null }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <ScrollView
        style={styles.stage}
        contentContainerStyle={{ paddingTop: top, paddingBottom: bottom, gap: spacing[4] }}
      >
        {reasons.map((trouble) => (
          <CantPlayView key={trouble} trouble={trouble} busy={false} notice={notice} act={noop} />
        ))}
      </ScrollView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1, backgroundColor: storyColors.ground } });

const stories: StoryModule = {
  title: 'Your videos / Linked videos',
  stories: {
    access: {
      name: 'No access',
      layout: 'fullscreen',
      render: () => <Reasons reasons={['ask', 'settings', 'blocked', 'choose']} />,
    },
    lost: {
      name: 'Gone, on another phone, no room',
      layout: 'fullscreen',
      render: () => <Reasons reasons={['find', 'gone', 'offline', 'full', 'broken']} />,
    },
  },
};
export default stories;
