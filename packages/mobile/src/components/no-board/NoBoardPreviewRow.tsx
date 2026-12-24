import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Climb } from '@boardsesh/shared-schema';
import { ClimbListItemContent } from '../ClimbListItemContent';
import { useClimbListThumbnailSize } from '../climb-list-thumbnail-metrics';
import { climbRowSeparatorInset } from '../climb-row-layout';
import { useClimbRowField } from '../../lib/climb-row-display-preference';
import { climbListRowStyles } from '../climb-list-row-styles';
import { useTheme } from '../../providers/theme-provider';
import type { NoBoardPreviewConfig } from '../../lib/boards/no-board-preview';
import { NO_BOARD_HERO_GUTTER } from '../../lib/boards/no-board-hero-layout';

type PreviewRowProps = {
  climb: Climb;
  rowIndex: number;
  config: NoBoardPreviewConfig;
  accessibilityHint: string;
  onPress: (rowIndex: number) => void;
};

export const NoBoardPreviewRow = memo(function NoBoardPreviewRow({
  climb,
  rowIndex,
  config,
  accessibilityHint,
  onPress,
}: PreviewRowProps) {
  const { systemColors } = useTheme();
  const hasThumbnail = useClimbRowField('thumbnail');
  const thumbnailSize = useClimbListThumbnailSize();
  const marginStart = climbRowSeparatorInset(hasThumbnail, NO_BOARD_HERO_GUTTER, thumbnailSize.width);
  const handlePress = useCallback(() => onPress(rowIndex), [onPress, rowIndex]);
  return (
    <Pressable
      testID={`no-board-preview-row-${rowIndex}`}
      onPress={handlePress}
      accessibilityRole="button"
      // No label of its own: React Native composes the name, grade and stats
      // from the row content, as the real list's rows do.
      accessibilityHint={accessibilityHint}
      style={{ backgroundColor: systemColors.background }}
    >
      <View style={[climbListRowStyles.contentRow, styles.rowGutter]}>
        <ClimbListItemContent
          climb={climb}
          boardName={config.boardName}
          layoutId={config.layoutId}
          sizeId={config.sizeId}
          setIds={config.setIds}
          angle={config.angle}
          // The glyph is the climber's own sends on their own board. There is
          // no board here, so the slot stays empty rather than reserved.
          showAscentStatus={false}
        />
      </View>
      <View style={[climbListRowStyles.separator, { marginStart, backgroundColor: systemColors.separator }]} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  // Rows keep the page's 16-point gutter, so their thumbnails line up with the
  // board's card and their grades with the lit climb's.
  rowGutter: {
    paddingHorizontal: NO_BOARD_HERO_GUTTER,
  },
});
