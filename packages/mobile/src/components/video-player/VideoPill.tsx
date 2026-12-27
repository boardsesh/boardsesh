import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { overVideo } from './over-video';

type VideoPillProps = Pick<ComponentProps<typeof Text>, 'variant' | 'numeric' | 'numberOfLines'> & {
  words: string;
  testID?: string;
};

/** A few words on the footage that nobody can press. A finger on them is on the video. */
export function VideoPill({ words, testID, variant = 'subheadline', ...text }: VideoPillProps) {
  return (
    <View
      style={[overVideo.pill, styles.untouchable]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      <Text variant={variant} emphasized color={storyColors.progress} maxFontSizeMultiplier={1.2} {...text}>
        {words}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ untouchable: { pointerEvents: 'none' } });
