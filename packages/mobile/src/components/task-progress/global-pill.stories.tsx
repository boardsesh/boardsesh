import { StyleSheet, View } from 'react-native';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { HomeStory } from '../home/Home.stories';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { GlobalPillStack } from '../../dev/fixtures/task-progress-pill-stack';

/** The real tab bar and Home behind, with stand-ins for what floats above the bar. */
function OnHome({ collapsed, ...controls }: StoryRenderControls & { collapsed: boolean }) {
  const bottom = useStoryBottomInset();
  return (
    <View style={styles.fill}>
      <HomeStory {...controls} />
      <GlobalPillStack collapsed={collapsed} bottom={bottom} />
    </View>
  );
}

const TAB_BAR = 83;
const TABS = [
  { icon: 'home', label: 'Home' },
  { icon: 'record', label: 'Session' },
  { icon: 'discover', label: 'Discover' },
  { icon: 'profile', label: 'Profile' },
  { icon: 'search', label: 'Climbs' },
] as const;

/** The same stack at 375 pt, with a drawn tab bar. */
function Narrow() {
  const { systemColors } = useTheme();
  return (
    <NarrowPhone>
      <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
        <View style={[styles.tabBar, { backgroundColor: systemColors.secondaryBackground }]}>
          {TABS.map(({ icon, label }) => (
            <View key={label} style={styles.tab}>
              <Icon name={icon} size={22} color={systemColors.secondaryLabel} />
              <Text variant="caption2" color={systemColors.secondaryLabel} maxFontSizeMultiplier={1}>
                {label}
              </Text>
            </View>
          ))}
        </View>
        <GlobalPillStack collapsed={false} bottom={TAB_BAR} />
      </View>
    </NarrowPhone>
  );
}

const onHome = (name: string, collapsed: boolean) => ({
  name,
  layout: 'fullscreen' as const,
  tab: 'home' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => <OnHome {...controls} collapsed={collapsed} />,
});

const stories: StoryModule = {
  title: 'Task progress / Global: pill',
  stories: {
    expanded: onHome('Pill above the MiniPlayer', false),
    collapsed: onHome('Collapsed to the ring', true),
    narrow: { name: '375 pt worst case', layout: 'fullscreen', render: () => <Narrow /> },
  },
};
export default stories;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: TAB_BAR,
    flexDirection: 'row',
    paddingTop: spacing[2],
  },
  tab: { flex: 1, alignItems: 'center', gap: 2 },
});
