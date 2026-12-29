import { memo, useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { gridColumns, type RunItem } from '../../lib/attempts/import-wizard/run-items';
import { useTheme } from '../../providers/theme-provider';
import { ProgressRing } from '../task-progress/ProgressRing';

const GAP = 2;
const DISC = 32;
const keyOf = ({ key }: RunItem) => key;

type RenderStill = (clipId: string) => ReactNode;
type CellProps = Omit<RunItem, 'key'> & { height: number; renderStill: RenderStill };

const RunCell = memo(function RunCell({ clipId, look, progress, height, renderStill }: CellProps) {
  const { surfaces, systemColors } = useTheme();
  return (
    <View style={[styles.cell, { height, backgroundColor: systemColors.tertiaryFill }]}>
      {clipId === null ? null : renderStill(clipId)}
      <View style={[styles.disc, { backgroundColor: surfaces.grouped.card }]}>
        <ProgressRing size={28} look={look} progress={progress} accessibilityLabel="" decorative />
      </View>
    </View>
  );
});

type RunGridProps = {
  items: readonly RunItem[];
  /** Stable. The picture of a video that is in. */
  renderStill: RenderStill;
};

/** The videos of an import with a ring on each, as Photos has them. */
export const RunGrid = memo(function RunGrid({ items, renderStill }: RunGridProps) {
  const { t } = useTranslation('video');
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setSize({ width: layout.width, height: layout.height });
  }, []);
  const columns = gridColumns(items.length, width);
  const rows = Math.ceil(items.length / columns);
  // A few videos fill the page. More keep the shape of a phone's video and scroll.
  const cellHeight = Math.max((width / columns) * 1.2, height / Math.max(1, rows)) - GAP;
  const renderItem = useCallback(
    ({ item: { key: _key, ...item } }: { item: RunItem }) => (
      <RunCell {...item} height={cellHeight} renderStill={renderStill} />
    ),
    [cellHeight, renderStill],
  );
  const done = items.filter(({ look }) => look === 'done').length;
  return (
    <View
      style={styles.fill}
      onLayout={measure}
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('wizard.working.grid', { done, count: items.length })}
      testID="import-grid"
    >
      {width > 0 ? (
        <FlashList
          key={columns}
          data={items}
          numColumns={columns}
          renderItem={renderItem}
          keyExtractor={keyOf}
          extraData={cellHeight}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill },
  cell: { flex: 1, margin: GAP / 2, overflow: 'hidden' },
  disc: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
