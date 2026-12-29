import type { TextStyle } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { Text } from '../Text';

/** The line under a list's name ("14 climbs · Saved by 12 climbers"). Nothing to say draws nothing, not a blank line. */
export function PlaylistMutedLine({ line, style }: { line: string | undefined; style?: TextStyle }) {
  const { systemColors } = useTheme();
  if (!line) {
    return null;
  }
  return (
    <Text variant="subheadline" color={systemColors.secondaryLabel} style={style}>
      {line}
    </Text>
  );
}
