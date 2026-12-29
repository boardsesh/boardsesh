import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivitySheet, type ActivitySheetSection } from './ActivitySheet';
import { useTaskStoryArt } from '../../dev/fixtures/task-progress-art';
import { activityRows, type TaskStoryLanguage } from '../../dev/fixtures/task-progress-rows';

const EXPECTED = ['0', '1', '2', 'board'] as const;
const noop = () => {};

const HEADINGS = {
  en: {
    title: 'Activity',
    close: 'Close',
    running: 'Running',
    waiting: 'Waiting',
    attention: 'Needs a look',
    finished: 'Finished',
  },
  de: {
    title: 'Aktivität',
    close: 'Schließen',
    running: 'Läuft',
    waiting: 'Wartet',
    attention: 'Bitte ansehen',
    finished: 'Fertig',
  },
} as const;

/** The sheet as it sits at its large detent, over the dimmed screen behind it. */
function Sheet({ language, ...controls }: StoryRenderControls & { language: TaskStoryLanguage }) {
  const art = useTaskStoryArt(EXPECTED, controls);
  const insets = useSafeAreaInsets();
  const { surfaces } = useTheme();
  if (!art) {
    return null;
  }
  const rows = activityRows(art, language);
  const headings = HEADINGS[language];
  const sections: ActivitySheetSection[] = (['running', 'waiting', 'attention', 'finished'] as const).map((key) => ({
    key,
    title: headings[key],
    rows: rows[key],
  }));
  return (
    <View style={[styles.behind, { paddingTop: insets.top + spacing[2] }]}>
      <View style={[styles.sheet, { backgroundColor: surfaces.grouped.page }]}>
        <View style={styles.grabber} />
        <ActivitySheet title={headings.title} closeLabel={headings.close} onClose={noop} sections={sections} />
      </View>
    </View>
  );
}

const story = (name: string, language: TaskStoryLanguage) => ({
  name,
  layout: 'fullscreen' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => <Sheet {...controls} language={language} />,
});

const stories: StoryModule = {
  title: 'Task progress / Activity sheet',
  stories: {
    mixed: story('Mixed states', 'en'),
    german: story('Mixed states, German placeholder copy', 'de'),
  },
};
export default stories;

const styles = StyleSheet.create({
  behind: { flex: 1, backgroundColor: '#000' },
  sheet: {
    flex: 1,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    overflow: 'hidden',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: borderRadius.full,
    backgroundColor: '#6E6E73',
    marginVertical: spacing[2],
  },
});
