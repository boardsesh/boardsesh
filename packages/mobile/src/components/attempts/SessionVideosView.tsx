import type { ReactNode } from 'react';
import { PostHogMaskView } from 'posthog-react-native';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { Text } from '../Text';

export type SessionVideosViewProps = {
  title: string;
  detail?: string;
  onPress: () => void;
  postAction?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

/** One quiet row. It is an offer on a page about the session, never a prompt over it. */
export function SessionVideosView({ title, detail, onPress, style, postAction }: SessionVideosViewProps) {
  const { brandColors, systemColors } = useTheme();
  return (
    <PostHogMaskView style={style}>
      <Card onPress={onPress} accessibilityLabel={[title, detail].filter(Boolean).join(', ')}>
        <View style={styles.row} testID="session-videos">
          <Icon name="video" size={22} color={brandColors.primary} />
          <View style={styles.words}>
            <Text variant="body" style={styles.title}>
              {title}
            </Text>
            {detail ? (
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {detail}
              </Text>
            ) : null}
          </View>
          <Icon name="chevron.right" size={16} color={systemColors.secondaryLabel} />
        </View>
      </Card>
      {postAction}
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1, gap: spacing[1] },
  title: { fontWeight: '600' },
});
