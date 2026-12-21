import type {
  CompViewerCategory,
  CompViewerDivision,
  CompViewerModel,
  CompViewerRow,
} from '../../lib/comps/comp-viewer-types';

// The Comp screen's list below its header (epic #8916, slice 7): one item per
// division heading, standing row, podium and schedule line, so a category of
// 200 climbers scrolls virtualised. Each item carries its own data, so the
// list's renderItem depends on nothing but stable callbacks.

export type CompWatchItem =
  | { type: 'heading'; key: string; heading: 'standings' | 'results' | 'schedule' }
  | {
      type: 'division';
      key: string;
      name: string;
      /** Climbers still in on the live climb; null when no climb is live. */
      stillIn: number | null;
      joinsAtClimb: number | null;
    }
  | {
      type: 'row';
      key: string;
      row: CompViewerRow;
      showLives: boolean;
      /** False until someone in the standings has a place: no empty rank column. */
      showPlace: boolean;
    }
  | { type: 'podium'; key: string; categoryName: string; division: CompViewerDivision }
  | { type: 'schedule'; key: string; category: CompViewerCategory; isFocus: boolean }
  | { type: 'note'; key: string; note: 'nobodyYet' | 'noResults' };

function standingsItems(model: CompViewerModel): CompWatchItem[] {
  const climbing = model.stage === 'live' || model.stage === 'break';
  if (model.stage === 'finished' || (model.stage === 'between' && model.results.length > 0)) {
    return [];
  }
  const items: CompWatchItem[] = [{ type: 'heading', key: 'heading:standings', heading: 'standings' }];
  const rows = model.divisions.reduce((count, division) => count + division.rows.length, 0);
  if (rows === 0) {
    items.push({ type: 'note', key: 'note:nobodyYet', note: 'nobodyYet' });
    return items;
  }
  const showPlace = model.divisions.some((division) => division.rows.some((row) => row.place != null));
  for (const division of model.divisions) {
    items.push({
      type: 'division',
      key: `division:${division.divisionUuid}`,
      name: division.name,
      stillIn: climbing ? division.stillInCount : null,
      joinsAtClimb: division.joinsAtClimb,
    });
    for (const row of division.rows) {
      items.push({ type: 'row', key: `row:${row.entrant.entrantUuid}`, row, showLives: climbing, showPlace });
    }
  }
  return items;
}

function resultItems(model: CompViewerModel): CompWatchItem[] {
  const over = model.stage === 'finished' || model.stage === 'between';
  if (!over) {
    return [];
  }
  const items: CompWatchItem[] = [{ type: 'heading', key: 'heading:results', heading: 'results' }];
  if (model.results.length === 0) {
    items.push({ type: 'note', key: 'note:noResults', note: 'noResults' });
    return items;
  }
  for (const result of model.results) {
    for (const division of result.divisions) {
      if (division.podium.length > 0) {
        items.push({
          type: 'podium',
          key: `podium:${result.category.categoryUuid}:${division.divisionUuid}`,
          categoryName: result.category.name,
          division,
        });
      }
    }
  }
  return items;
}

export function buildCompWatchItems(model: CompViewerModel): CompWatchItem[] {
  const items = [...standingsItems(model), ...resultItems(model)];
  if (model.schedule.length > 1 || model.stage === 'upcoming') {
    items.push({ type: 'heading', key: 'heading:schedule', heading: 'schedule' });
    for (const category of model.schedule) {
      items.push({
        type: 'schedule',
        key: `schedule:${category.categoryUuid}`,
        category,
        isFocus: category.categoryUuid === model.focus?.categoryUuid,
      });
    }
  }
  return items;
}
