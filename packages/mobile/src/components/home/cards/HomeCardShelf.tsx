import { FlashList, useMappingHelper, type ListRenderItem } from '@shopify/flash-list';
import { Fragment, memo, useCallback, useMemo, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';

/** Fewer climbs than this stay in one row: two short columns would look like a mistake. */
const TWO_ROWS_FROM = 4;

type Column<Item> = { key: string; start: number; items: readonly Item[] };
type HomeCardShelfProps<Item> = {
  items: readonly Item[];
  keyOf: (item: Item) => string;
  /** Keep its identity. `position` is the item's place on the shelf. */
  renderCard: (item: Item, position: number) => ReactElement;
  /** Two fills each column top to bottom, as Apple Music's song shelves do. */
  rows?: 1 | 2;
};

export function shelfColumns<Item>(items: readonly Item[], keyOf: (item: Item) => string, rows: 1 | 2): Column<Item>[] {
  const perColumn = items.length < TWO_ROWS_FROM ? 1 : rows;
  const columns: Column<Item>[] = [];
  for (let start = 0; start < items.length; start += perColumn) {
    columns.push({ key: keyOf(items[start]), start, items: items.slice(start, start + perColumn) });
  }
  return columns;
}

const CardGap = () => <View style={styles.gap} />;
const keyOfColumn = ({ key }: Column<unknown>) => key;

function ShelfColumn<Item>({
  column,
  keyOf,
  renderCard,
}: Pick<HomeCardShelfProps<Item>, 'keyOf' | 'renderCard'> & { column: Column<Item> }) {
  const { getMappingKey } = useMappingHelper();
  return (
    <View style={styles.column}>
      {column.items.map((item, row) => (
        // Not the climb's own key: the list reuses a column for the next climbs, and that would rebuild every card.
        <Fragment key={getMappingKey(keyOf(item), row)}>{renderCard(item, column.start + row)}</Fragment>
      ))}
    </View>
  );
}

/** A Home shelf that scrolls sideways, whatever its cards look like. */
function HomeCardShelfView<Item>({ items, keyOf, renderCard, rows = 1 }: HomeCardShelfProps<Item>) {
  const columns = useMemo(() => shelfColumns(items, keyOf, rows), [items, keyOf, rows]);
  const renderItem = useCallback<ListRenderItem<Column<Item>>>(
    ({ item: column }) => <ShelfColumn column={column} keyOf={keyOf} renderCard={renderCard} />,
    [keyOf, renderCard],
  );
  return (
    <FlashList
      horizontal
      data={columns}
      renderItem={renderItem}
      keyExtractor={keyOfColumn}
      ItemSeparatorComponent={CardGap}
      contentContainerStyle={styles.content}
      showsHorizontalScrollIndicator={false}
    />
  );
}

export const HomeCardShelf = memo(HomeCardShelfView) as typeof HomeCardShelfView;

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4] },
  gap: { width: spacing[3] },
  column: { gap: spacing[2] },
});
