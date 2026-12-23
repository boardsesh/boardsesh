import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * An icon with a word for screen readers, for a glyph inside a row that is read
 * as one element. `collapsable={false}` is what makes the word heard: React
 * Native drops a view that only carries a label, and TalkBack then reads the
 * icon font's private-use character instead. It is not `accessible`, so it adds
 * no stop of its own.
 */
export function SpokenGlyph({
  label,
  style,
  children,
}: {
  label: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <View collapsable={false} accessibilityRole="image" accessibilityLabel={label} style={style}>
      {children}
    </View>
  );
}
