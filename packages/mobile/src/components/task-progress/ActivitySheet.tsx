import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList } from '../InsetGroupedList';
import { SectionHeader } from '../SectionHeader';
import { SheetTopBar } from '../SheetTopBar';
import { TaskRow, type TaskRowProps } from './TaskRow';

export type ActivitySheetSection = {
  key: 'running' | 'waiting' | 'attention' | 'finished';
  title: string;
  rows: readonly (TaskRowProps & { id: string })[];
};

export type ActivitySheetProps = {
  title: string;
  closeLabel: string;
  onClose: () => void;
  sections: readonly ActivitySheetSection[];
};

/** Everything that is running, waiting, stuck or just finished. */
export const ActivitySheet = memo(function ActivitySheet({ title, closeLabel, onClose, sections }: ActivitySheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.root}>
      <SheetTopBar title={title} leading={{ kind: 'close', onPress: onClose, accessibilityLabel: closeLabel }} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[6] }]}>
        {sections
          .filter((section) => section.rows.length > 0)
          .map((section) => (
            <View key={section.key}>
              <SectionHeader title={section.title} />
              <View style={styles.card}>
                <InsetGroupedList>
                  {section.rows.map(({ id, ...row }) => (
                    <TaskRow key={id} {...row} />
                  ))}
                </InsetGroupedList>
              </View>
            </View>
          ))}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { gap: spacing[2] },
  card: { paddingHorizontal: spacing[4] },
});
