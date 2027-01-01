import {
  buildAggregatedStackedBars as stacked,
  buildWeeklyBars as weekly,
  buildFlashRedpointBars as grouped,
  buildAggregatedFlashRedpointBars as combined,
  buildVPointsTimeline as timeline,
} from '@boardsesh/profile-stats';
import { colorStackedBars, colorWeeklyBars, colorGroupedBars, colorVPointsTimeline } from '../chart-data-builders';

export { filterLogbookByTimeframe } from '@boardsesh/profile-stats';
export { buildStatisticsSummary } from '../chart-data-builders';

// Exercise the web palette with real server aggregates from the logbook fixtures.
export const buildAggregatedStackedBars = (...args: Parameters<typeof stacked>) => colorStackedBars(stacked(...args));
export const buildWeeklyBars = (...args: Parameters<typeof weekly>) => colorWeeklyBars(weekly(...args));
export const buildFlashRedpointBars = (...args: Parameters<typeof grouped>) => colorGroupedBars(grouped(...args));
export const buildAggregatedFlashRedpointBars = (...args: Parameters<typeof combined>) =>
  colorGroupedBars(combined(...args));
export const buildVPointsTimeline = (...args: Parameters<typeof timeline>) => colorVPointsTimeline(timeline(...args));
