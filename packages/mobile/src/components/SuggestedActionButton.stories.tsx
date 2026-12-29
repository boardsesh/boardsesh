// A suggested answer beside the plain and filled ones, sized as a bottom bar
// sizes them. A story may not import the bar itself: no-bottom-footers.test.ts
// keeps that list to product screens.
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { StoryPage, StoryPageLabel } from '../dev/stories/StoryPage';
import type { StoryModule } from '../dev/stories/types';
import { spacing } from '../theme/tokens';
import { Button } from './Button';
import { bottomActionHeight, BOTTOM_ACTION_STACK_GAP } from './bottom-action-metrics';
import { SuggestedActionButton } from './SuggestedActionButton';

const noop = () => {};

function Answers() {
  const { fontScale } = useWindowDimensions();
  const height = bottomActionHeight(fontScale);
  const half = { flex: 1, height };
  const full = { alignSelf: 'stretch' as const, height };
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Suggested beside a plain answer</StoryPageLabel>
      <View style={styles.row}>
        <Button title="Attempt" variant="tonal" size="large" onPress={noop} style={half} />
        <SuggestedActionButton title="Send" icon="tick" onPress={noop} style={half} />
      </View>
      <StoryPageLabel>Suggested beside a filled answer</StoryPageLabel>
      <View style={styles.row}>
        <SuggestedActionButton title="Attempt" onPress={noop} style={half} />
        <Button title="Send" size="large" onPress={noop} style={half} />
      </View>
      <StoryPageLabel>Stacked, loading and disabled</StoryPageLabel>
      <View style={styles.stack}>
        <SuggestedActionButton title="Send" onPress={noop} style={full} />
        <SuggestedActionButton title="Send" loading onPress={noop} style={full} />
        <SuggestedActionButton title="Send" disabled onPress={noop} style={full} />
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Controls / Suggested answer',
  stories: { answers: { name: 'Suggested answer', layout: 'fullscreen', render: () => <Answers /> } },
};
export default stories;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[6] },
  stack: { gap: BOTTOM_ACTION_STACK_GAP, paddingHorizontal: spacing[6] },
});
