import { memo, useCallback, useMemo } from 'react';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { CompViewerModel } from '../../lib/comps/comp-viewer-types';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { spacing } from '../../theme/tokens';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { CompWatchHeader, type CompYouActions } from './CompWatchHeader';
import {
  CompDivisionHeading,
  CompNote,
  CompPodium,
  CompScheduleRow,
  CompSectionHeading,
  CompStandingRow,
} from './CompWatchRows';
import { buildCompWatchItems, type CompWatchItem } from './comp-watch-items';

export type CompWatchViewProps = {
  model: CompViewerModel;
  /** The comp's board, for the climb's art; null draws a plain tile until it loads. */
  board: CompBoard | null;
  you: CompYouActions;
};

const keyExtractor = (item: CompWatchItem) => item.key;
const getItemType = (item: CompWatchItem) => item.type;

/**
 * The Comp screen for competitors and spectators (epic #8916, slice 7): the
 * category and the climb on the wall, who is up, standings per division with
 * lives as discs, podiums once a category is over, and the schedule. Public
 * data only; names exactly as the server sends them. Virtualised, because a
 * category can have 200 climbers.
 */
export const CompWatchView = memo(function CompWatchView({ model, board, you }: CompWatchViewProps) {
  const { t } = useTranslation('comps');
  const bottomChrome = useBottomChromeMetrics();
  const items = useMemo(() => buildCompWatchItems(model), [model]);
  const contentStyle = useMemo(
    () => ({ paddingBottom: bottomChrome.scrollBottomPadding + spacing[6] }),
    [bottomChrome.scrollBottomPadding],
  );
  const header = useMemo(() => <CompWatchHeader model={model} board={board} you={you} />, [model, board, you]);
  const renderItem = useCallback(
    ({ item }: { item: CompWatchItem }) => {
      switch (item.type) {
        case 'heading':
          return <CompSectionHeading title={t(`climber.screen.${item.heading}`)} />;
        case 'division':
          return <CompDivisionHeading name={item.name} stillIn={item.stillIn} joinsAtClimb={item.joinsAtClimb} />;
        case 'row':
          return <CompStandingRow row={item.row} showLives={item.showLives} showPlace={item.showPlace} />;
        case 'podium':
          return <CompPodium categoryName={item.categoryName} division={item.division} />;
        case 'schedule':
          return <CompScheduleRow category={item.category} isFocus={item.isFocus} />;
        case 'note':
          return <CompNote text={t(`climber.screen.${item.note}`)} />;
      }
    },
    [t],
  );
  return (
    <FlashList
      data={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      getItemType={getItemType}
      ListHeaderComponent={header}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={contentStyle}
      testID="comp-watch-list"
    />
  );
});
