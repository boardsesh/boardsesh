import { memo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { CompEntrantLabel } from '@boardsesh/kiosk';
import type { WallDisplayCompModel } from '../../lib/comps/comp-screen-model';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Text } from '../Text';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { entrantLabel } from './comp-climber-text';
import { WallDisplayField, shownFieldColumns } from './WallDisplayField';
import { WallDisplayPodium, WallDisplayResult } from './WallDisplayPodiums';
import { WallDisplayRail } from './WallDisplayRail';
import { WALL_COLUMN_GAP, WALL_PADDING, wallDisplayLayout } from './wall-display-layout';

/** The wall display's Exit and Settings sit in the top leading corner: the band above the content keeps them off the climb. */
const CONTROLS_BAND = 64;
/** A running-order cell: the number and a name of about 16 characters at title3. */
const RUNNING_ORDER_CELL_WIDTH = 220;

export type WallDisplayCompViewProps = {
  model: WallDisplayCompModel;
  board: CompBoard | null;
};

/**
 * The board art for a state: the live (or last) climb, the bare board while
 * the board is closed or free, nothing once results take the screen.
 */
function artFor(model: WallDisplayCompModel): { frames: string; mirrored: boolean; climbKey?: string } | null {
  switch (model.kind) {
    case 'climb_live':
      return { frames: model.climb.frames, mirrored: model.climb.mirrored, climbKey: model.climb.rungUuid };
    case 'category_starting':
    case 'break':
      return { frames: '', mirrored: false };
    default:
      return null;
  }
}

/** How many columns (division, podium or category) share the width under the rail. */
function bodyColumnCount(model: WallDisplayCompModel): number {
  switch (model.kind) {
    case 'climb_live':
    case 'break':
      return shownFieldColumns(model.field).length;
    case 'category_finished':
      return model.podiums.length;
    case 'comp_finished':
      return model.results.length;
    default:
      return 1;
  }
}

const RunningOrder = memo(function RunningOrder({
  entrants,
  hiddenCount,
}: {
  entrants: CompEntrantLabel[];
  hiddenCount: number;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  return (
    <View style={styles.runningOrder} testID="wall-display-running-order">
      <Text variant="title3" accessibilityRole="header">
        {t('climber.wall.runningOrder')}
      </Text>
      <View style={styles.runningOrderCells}>
        {entrants.map((entrant) => (
          <View key={entrant.entrantUuid} style={styles.runningOrderCell}>
            <Text variant="headline" color={systemColors.secondaryLabel} style={styles.order}>
              {entrant.runningOrder}
            </Text>
            <Text variant="title3" numberOfLines={1} style={styles.flex}>
              {entrantLabel(entrant, t)}
            </Text>
          </View>
        ))}
        {hiddenCount > 0 ? (
          <Text variant="title3" color={systemColors.secondaryLabel} style={styles.runningOrderCell}>
            {t('climber.wall.more', { number: hiddenCount })}
          </Text>
        ) : null}
      </View>
    </View>
  );
});

/** Under the art and rail: the running order, the field, the podiums or the night's results. */
function Body({ model, columnWidth }: { model: WallDisplayCompModel; columnWidth: number }) {
  switch (model.kind) {
    case 'category_starting':
      return <RunningOrder entrants={model.runningOrder} hiddenCount={model.hiddenRunningOrderCount} />;
    case 'climb_live':
    case 'break':
      return <WallDisplayField field={model.field} columnWidth={columnWidth} />;
    case 'category_finished':
      return (
        <>
          {model.podiums.map((podium) => (
            <WallDisplayPodium
              key={podium.divisionUuid}
              categoryName={model.category.name}
              podium={podium}
              width={columnWidth}
            />
          ))}
        </>
      );
    case 'comp_finished':
      return (
        <>
          {model.results.map(({ category, podiums }) => (
            <WallDisplayResult key={category.categoryUuid} category={category} podiums={podiums} width={columnWidth} />
          ))}
        </>
      );
    default:
      return null;
  }
}

/**
 * The iPad wall display while its board runs a comp (epic #8916), read from
 * across the gym. It draws the screen model the web kiosk's TV draws
 * (`buildCompScreenModel` from `@boardsesh/kiosk`, #8971), in the iPad's own
 * layout: the climb with nothing over it, the words beside it, and the
 * field, podiums or results under both.
 */
export const WallDisplayCompView = memo(function WallDisplayCompView({ model, board }: WallDisplayCompViewProps) {
  const { systemColors } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const art = artFor(model);
  const layout = wallDisplayLayout({ width, height }, bodyColumnCount(model));
  return (
    <View
      style={[styles.root, { backgroundColor: systemColors.background, paddingTop: insets.top + CONTROLS_BAND }]}
      testID="wall-display-comp"
    >
      <View style={styles.top}>
        {art && board ? (
          <ClimbListThumbnail
            climbUuid={art.climbKey}
            frames={art.frames}
            boardName={board.boardName}
            layoutId={board.layoutId}
            sizeId={board.sizeId}
            setIds={board.setIds}
            mirrored={art.mirrored}
            size={layout.art}
            renderWidth={Math.min(width, layout.art.width * 2)}
          />
        ) : null}
        <WallDisplayRail model={model} />
      </View>
      <View style={styles.columns}>
        <Body model={model} columnWidth={layout.columnWidth} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, padding: WALL_PADDING, gap: spacing[5] },
  top: { flexDirection: 'row', gap: spacing[6], alignItems: 'flex-start' },
  // As many columns or podiums to a row as fit; the rest wrap under them.
  columns: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start', gap: WALL_COLUMN_GAP },
  runningOrder: { flex: 1, gap: spacing[3] },
  runningOrderCells: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6], rowGap: spacing[2] },
  runningOrderCell: { width: RUNNING_ORDER_CELL_WIDTH, flexDirection: 'row', alignItems: 'baseline', gap: spacing[3] },
  order: { width: 32 },
  flex: { flex: 1, minWidth: 0 },
});
