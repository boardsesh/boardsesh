import type { StyleProp, TextStyle } from 'react-native';
import { Text } from '../Text';

type WordsProps = { style: StyleProp<TextStyle> };

/** The name of the climb: two lines, and smaller letters for what doesn't fit in those. */
export const ClimbName = ({ name, style }: WordsProps & { name: string }) => (
  <Text
    allowFontScaling={false}
    numberOfLines={2}
    adjustsFontSizeToFit
    minimumFontScale={0.4}
    color="#FFFFFF"
    style={style}
  >
    {name}
  </Text>
);

/** "V3 · 40°" on a line of its own. It gets smaller before a grade would be cut. */
export const GradeLine = ({ line, style }: WordsProps & { line: string | null }) =>
  line ? (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.4}
      color="#FFFFFF"
      style={style}
    >
      {line}
    </Text>
  ) : null;
