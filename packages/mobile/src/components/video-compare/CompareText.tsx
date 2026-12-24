import type { ComponentProps } from 'react';
import { Text } from '../Text';
import { COMPARE_TEXT_SCALE } from './compare-styles';

/** Words around the videos. They stop growing before there is no room left for a video. */
export function CompareText(props: ComponentProps<typeof Text>) {
  return <Text maxFontSizeMultiplier={COMPARE_TEXT_SCALE} {...props} />;
}
