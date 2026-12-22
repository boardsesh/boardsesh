// Look B (#8409), TEMPORARY for the shot round: the rung row, then the newest
// history rows drawn by the Your points screen's own row, so they look the
// same here as there. The rows are not buttons: the rung row and See all open
// Your points, where a row opens its climb.

import { memo } from 'react';
import { View } from 'react-native';
import { InsetGroupedCell } from '../../InsetGroupedCell';
import { ContributionGroupRow } from '../../contributions/ContributionGroupRow';
import type { ContributionCardPosition } from '../../contributions/contributions-view-model';
import { PointsRungRow, type PointsShelfLookProps } from './PointsShelfCompact';

function rowPosition(index: number, count: number): ContributionCardPosition {
  return index === count - 1 ? 'last' : 'middle';
}

export const PointsShelfRecent = memo(function PointsShelfRecent({ model, onOpen }: PointsShelfLookProps) {
  const rows = model.recentRows;
  return (
    <View testID="profile-points-recent">
      <InsetGroupedCell position={rows.length > 0 ? 'first' : 'only'} separatorInset="gutter">
        <PointsRungRow model={model} onOpen={onOpen} />
      </InsetGroupedCell>
      {rows.map((row, index) => (
        <ContributionGroupRow key={row.key} row={row} position={rowPosition(index, rows.length)} />
      ))}
    </View>
  );
});
