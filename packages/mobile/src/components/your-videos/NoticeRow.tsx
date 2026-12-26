import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { Text } from '../Text';

type NoticeRowProps = {
  /** Null while something is going on. */
  icon: IconName | null;
  title: string;
  detail?: string;
  action: { label: string; onPress: () => void };
};

/** One row over the videos: an import that is going on, videos to find on this phone, or finishes to check. */
export function NoticeRow({ icon, title, detail, action }: NoticeRowProps) {
  const { systemColors } = useTheme();
  return (
    <View style={insetGroupedRowStyles.row}>
      <View style={insetGroupedRowStyles.leading}>
        {icon ? <Icon name={icon} size={22} color={systemColors.secondaryLabel} /> : <ActivityIndicator />}
      </View>
      <View style={[insetGroupedRowStyles.text, styles.text]} accessibilityLiveRegion="polite">
        <Text variant="body" numeric>
          {title}
        </Text>
        {detail ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Button title={action.label} variant="tonal" size="small" onPress={action.onPress} />
    </View>
  );
}

const styles = StyleSheet.create({ text: { gap: 2 } });
