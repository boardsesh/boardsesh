import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useClimbRowDisplay } from '../../lib/climb-row-display-preference';
import { useTheme } from '../../providers/theme-provider';
import { ClimbListRowSkeleton } from '../ClimbListRowSkeleton';
import {
  DEFAULT_CLIMB_ROW_SURFACE,
  climbRowLayout,
  climbRowSkeletonCount,
  type ClimbRowSurface,
} from '../climb-row-layout';
import { useClimbListThumbnailSize, useClimbRowWidth, type ClimbListColumns } from '../climb-list-thumbnail-metrics';

// What this list lets its rows show, for sizing their placeholders: the one
// surface with playlist tags.
const CLIMB_LIST_ROW_SURFACE: ClimbRowSurface = {
  ...DEFAULT_CLIMB_ROW_SURFACE,
  showPlaylistChips: true,
  showProgress: true,
};

/**
 * Placeholder rows for this list. `count` is how many rows of the default
 * height cover the space; the climber's rows can be much shorter than that (a
 * row with no thumbnail is as little as 44pt), so as many are drawn as it takes
 * to cover the same space.
 */
export function ClimbListSkeletonRows({
  count,
  columns,
  supportsMirroring,
}: {
  count: number;
  columns: ClimbListColumns;
  supportsMirroring: boolean;
}) {
  const display = useClimbRowDisplay();
  const { fontScale } = useWindowDimensions();
  const { textStyles: typeScale } = useTheme();
  const thumbnailSize = useClimbListThumbnailSize();
  const rowWidth = useClimbRowWidth();
  const rowHeight = climbRowLayout({
    display,
    surface: CLIMB_LIST_ROW_SURFACE,
    supportsMirroring,
    fontScale,
    rowWidth,
    typeScale,
    thumbnailSize,
  }).estimatedHeight;
  const renderSkeleton = (key: string) => (
    <ClimbListRowSkeleton
      key={key}
      showPlaylistChips={CLIMB_LIST_ROW_SURFACE.showPlaylistChips}
      showProgress
      supportsMirroring={supportsMirroring}
    />
  );

  return (
    <View>
      {Array.from({ length: climbRowSkeletonCount(count, rowHeight, thumbnailSize) }, (_row, rowIndex) =>
        columns === 1 ? (
          renderSkeleton(`climb-skeleton-${rowIndex}`)
        ) : (
          // Laid out like the list's grid: each placeholder takes an equal share
          // of the row, as FlashList gives each cell.
          <View key={`climb-skeleton-${rowIndex}`} style={styles.skeletonGridRow}>
            {Array.from({ length: columns }, (_cell, cellIndex) => (
              <View key={cellIndex} style={styles.skeletonGridCell}>
                {renderSkeleton('skeleton')}
              </View>
            ))}
          </View>
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  skeletonGridRow: {
    flexDirection: 'row',
  },
  skeletonGridCell: {
    flex: 1,
    minWidth: 0,
  },
});
