import { describe, expect, it } from 'vitest';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import {
  STORY_COMP_BREAK,
  STORY_COMP_FINISHED,
  STORY_COMP_LIVE,
  STORY_COMP_UPCOMING,
  STORY_SERVER_NOW_MS,
} from '../../../dev/fixtures/comp-live';
import { buildCompViewerModel } from '../../../lib/comps/comp-viewer-model';
import type { CompViewerModel } from '../../../lib/comps/comp-viewer-types';
import { buildCompWatchItems, type CompWatchItem } from '../comp-watch-items';

function model(snapshot: CompLiveSnapshot): CompViewerModel {
  const built = buildCompViewerModel({ comp: snapshot.comp, snapshot, myEntries: [], nowMs: STORY_SERVER_NOW_MS });
  if (!built) {
    throw new Error('fixture builds no model');
  }
  return built;
}

const types = (items: CompWatchItem[]) => items.map((item) => item.type);

describe('buildCompWatchItems', () => {
  it('lists each division with its standings and lives while a climb is live', () => {
    const items = buildCompWatchItems(model(STORY_COMP_LIVE));
    expect(items[0]).toMatchObject({ type: 'heading', heading: 'standings' });
    const divisions = items.filter((item) => item.type === 'division');
    expect(divisions.map((item) => item.name)).toEqual(['Open', 'Youth']);
    expect(divisions.every((item) => typeof item.stillIn === 'number')).toBe(true);
    const rows = items.filter((item) => item.type === 'row');
    expect(rows).toHaveLength(5);
    expect(rows.every((item) => item.showLives)).toBe(true);
    expect(rows.every((item) => item.showPlace)).toBe(true);
    expect(types(items)).not.toContain('podium');
  });

  it('keeps lives through a break', () => {
    const rows = buildCompWatchItems(model(STORY_COMP_BREAK)).filter((item) => item.type === 'row');
    expect(rows.every((item) => item.showLives)).toBe(true);
  });

  it('swaps standings for a podium per division once the comp is over', () => {
    const items = buildCompWatchItems(model(STORY_COMP_FINISHED));
    expect(types(items)).not.toContain('row');
    expect(items[0]).toMatchObject({ type: 'heading', heading: 'results' });
    const podiums = items.filter((item) => item.type === 'podium');
    expect(podiums.map((item) => item.division.name)).toEqual(['Open', 'Youth']);
    expect(podiums.every((item) => item.categoryName === 'Open')).toBe(true);
  });

  it('shows the roster without lives and the schedule before the start', () => {
    const items = buildCompWatchItems(model(STORY_COMP_UPCOMING));
    const rows = items.filter((item) => item.type === 'row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((item) => !item.showLives)).toBe(true);
    // Nobody has a place yet, so no row keeps an empty rank column.
    expect(rows.every((item) => item.row.place === null && !item.showPlace)).toBe(true);
    expect(items.filter((item) => item.type === 'division').every((item) => item.stillIn === null)).toBe(true);
    expect(items.find((item) => item.type === 'heading' && item.heading === 'schedule')).toBeDefined();
    expect(items.find((item) => item.type === 'schedule')).toMatchObject({ isFocus: true });
  });

  it('says nobody is in yet for an empty roster', () => {
    const empty: CompLiveSnapshot = {
      ...STORY_COMP_UPCOMING,
      comp: {
        ...STORY_COMP_UPCOMING.comp,
        categories: STORY_COMP_UPCOMING.comp.categories.map((category) => ({ ...category, entrants: [] })),
      },
    };
    expect(buildCompWatchItems(model(empty)).slice(0, 2)).toMatchObject([
      { type: 'heading', heading: 'standings' },
      { type: 'note', note: 'nobodyYet' },
    ]);
  });

  it('gives every item a unique key', () => {
    for (const snapshot of [STORY_COMP_LIVE, STORY_COMP_FINISHED, STORY_COMP_UPCOMING]) {
      const keys = buildCompWatchItems(model(snapshot)).map((item) => item.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
