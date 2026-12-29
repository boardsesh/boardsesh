import { memo, useCallback, type ReactElement } from 'react';
import { StyleSheet, View, type FlatListProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { TaskListItem } from '@boardsesh/long-tasks';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { SectionHeader } from '../SectionHeader';
import { BottomSheetFlatList } from '../sheet-presentation';

export type ActivityTaskItem = Extract<TaskListItem, { type: 'task' }>;

export type ActivityListProps = {
  items: readonly TaskListItem[];
  /** Stable between renders; the row it returns reads its own task. */
  renderTask: (id: string) => ReactElement;
  /** Under the last section. */
  footer?: ReactElement;
};

const SheetList = BottomSheetFlatList as unknown as React.ComponentType<FlatListProps<TaskListItem>>;

const itemKey = (item: TaskListItem) => item.key;

/** One row's piece of its section's card: rounded at the ends, a hairline between. */
const TaskCell = memo(function TaskCell({
  item,
  renderTask,
}: {
  item: ActivityTaskItem;
  renderTask: ActivityListProps['renderTask'];
}) {
  const { surfaces, systemColors } = useTheme();
  return (
    <View
      style={[
        styles.cell,
        { backgroundColor: surfaces.grouped.card },
        item.isFirst && styles.first,
        item.isLast && styles.last,
      ]}
    >
      {item.isFirst ? null : <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />}
      {renderTask(item.id)}
    </View>
  );
});

/** Running, waiting, needs a look, finished: virtualised, one card per section. */
export const ActivityList = memo(function ActivityList({ items, renderTask, footer }: ActivityListProps) {
  const { t } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const renderItem = useCallback(
    ({ item }: { item: TaskListItem }) =>
      item.type === 'header' ? (
        <SectionHeader title={t(`mobile.longTasks.sections.${item.section}`)} />
      ) : (
        <TaskCell item={item} renderTask={renderTask} />
      ),
    [t, renderTask],
  );
  return (
    <SheetList
      data={items}
      renderItem={renderItem}
      keyExtractor={itemKey}
      ListFooterComponent={footer}
      ListFooterComponentStyle={styles.footer}
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing[6] }}
    />
  );
});

const styles = StyleSheet.create({
  cell: { marginHorizontal: spacing[4], overflow: 'hidden' },
  footer: { marginHorizontal: spacing[4], marginTop: spacing[6] },
  first: { borderTopLeftRadius: borderRadius.lg, borderTopRightRadius: borderRadius.lg },
  last: { borderBottomLeftRadius: borderRadius.lg, borderBottomRightRadius: borderRadius.lg },
  separator: { height: StyleSheet.hairlineWidth, marginStart: spacing[4] },
});
