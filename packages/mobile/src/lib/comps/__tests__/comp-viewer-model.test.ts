import { describe, expect, it } from 'vitest';
import type { CompLiveSnapshot, MyCompEntry } from '@boardsesh/graphql/operations';
import {
  STORY_COMP_BREAK,
  STORY_COMP_FINISHED,
  STORY_COMP_LAST_LIFE,
  STORY_COMP_LIVE,
  STORY_COMP_UPCOMING,
  STORY_MY_ENTRY,
  STORY_SERVER_NOW_MS,
} from '../../../dev/fixtures/comp-live';
import { buildCompViewerModel, COMP_CALL_VISIBLE_MS, viewerHasFinishedCategory } from '../comp-viewer-model';
import { indexCategory, turnsBefore } from '../comp-viewer-rows';

function build(snapshot: CompLiveSnapshot | null, myEntries: MyCompEntry[] = [], nowMs = STORY_SERVER_NOW_MS) {
  return buildCompViewerModel({ comp: snapshot?.comp ?? null, snapshot, myEntries, nowMs });
}

function entryAs(entrantUuid: string): MyCompEntry {
  return { ...STORY_MY_ENTRY, entrantUuid };
}

describe('buildCompViewerModel', () => {
  it('is null without a comp', () => {
    expect(build(null)).toBeNull();
  });

  it('shows the live climb, who is up and the next two', () => {
    const model = build(STORY_COMP_LIVE);
    expect(model?.stage).toBe('live');
    expect(model?.focus?.name).toBe('Open');
    expect(model?.climb).toMatchObject({ position: 3, gradeLabel: 'V5', mirrored: true });
    expect(model?.climb?.frames.length).toBeGreaterThan(0);
    expect(model?.upNow).toMatchObject({
      entrant: { screenName: 'Sam Okafor', runningOrder: 1 },
      lives: { left: 2, total: 3 },
      attempt: 2,
    });
    expect(model?.upNext.map((name) => name.screenName)).toEqual(['Mia Jansen', 'Ana Petrović']);
  });

  it('keeps names as the server sent them: null without consent', () => {
    const model = build(STORY_COMP_LIVE);
    const lucia = model?.divisions.flatMap((division) => division.rows).find((row) => row.entrant.runningOrder === 3);
    expect(lucia?.entrant.screenName).toBeNull();
  });

  it('puts each division in its own column, best first', () => {
    const model = build(STORY_COMP_LIVE);
    expect(model?.divisions.map((division) => division.name)).toEqual(['Open', 'Youth']);
    const open = model?.divisions[0];
    expect(open?.rows[0].entrant.runningOrder).toBe(3);
    expect(open?.stillInCount).toBe(3);
    expect(open?.rows.find((row) => row.onMat)?.entrant.runningOrder).toBe(1);
  });

  it('shows the call for six seconds from its server time', () => {
    const at = Date.parse(STORY_COMP_LIVE.lastCall?.at ?? '');
    expect(build(STORY_COMP_LIVE, [], at + 1_000)?.call).toMatchObject({
      kind: 'life_lost',
      expiresAt: at + COMP_CALL_VISIBLE_MS,
    });
    expect(build(STORY_COMP_LIVE, [], at + COMP_CALL_VISIBLE_MS)?.call).toBeNull();
  });

  it('frees the screen into a break while paused', () => {
    const model = build(STORY_COMP_BREAK);
    expect(model?.stage).toBe('break');
    expect(model?.climb?.position).toBe(3);
    expect(model?.upNow?.entrant.runningOrder).toBe(1);
  });

  it('shows podiums for every division when finished', () => {
    const model = build(STORY_COMP_FINISHED);
    expect(model?.stage).toBe('finished');
    expect(model?.climb).toBeNull();
    expect(model?.upNow).toBeNull();
    expect(model?.results).toHaveLength(1);
    const podiums = model?.results[0].divisions.map((division) => division.podium.map((row) => row.place));
    expect(podiums).toEqual([[1, 2, 3], [1]]);
    expect(model?.results[0].divisions[0].podium[0].gradeReached).toBe('V6');
  });

  it('falls back to the roster before the first category starts', () => {
    const model = build(STORY_COMP_UPCOMING);
    expect(model?.stage).toBe('upcoming');
    expect(model?.focus?.name).toBe('Open');
    expect(model?.climb).toBeNull();
    expect(model?.divisions[0].rows.every((row) => row.status === 'waiting' && row.place === null)).toBe(true);
    expect(model?.divisions[1].joinsAtClimb).toBe(2);
  });

  it('ignores a snapshot of another comp', () => {
    const other = { ...STORY_COMP_LIVE, comp: { ...STORY_COMP_LIVE.comp, uuid: 'other-comp' } };
    const model = buildCompViewerModel({
      comp: STORY_COMP_UPCOMING.comp,
      snapshot: other,
      myEntries: [],
      nowMs: STORY_SERVER_NOW_MS,
    });
    expect(model?.stage).toBe('upcoming');
    expect(model?.upNow).toBeNull();
  });

  it('derives the stage from category states without a snapshot', () => {
    const model = buildCompViewerModel({
      comp: STORY_COMP_BREAK.comp,
      snapshot: null,
      myEntries: [],
      nowMs: STORY_SERVER_NOW_MS,
    });
    expect(model?.stage).toBe('break');
    expect(model?.climb).toBeNull();
  });
});

describe('the viewer’s own entry', () => {
  it.each([
    ['story-entrant-1', 'on'],
    ['story-entrant-2', 'next'],
    ['story-entrant-3', 'through'],
    ['story-entrant-4', 'no_show'],
  ])('%s reads %s on the live climb', (entrantUuid, kind) => {
    expect(build(STORY_COMP_LIVE, [entryAs(entrantUuid)])?.you?.status.kind).toBe(kind);
  });

  it('counts the climbers who go before them', () => {
    expect(build(STORY_COMP_LIVE, [entryAs('story-entrant-5')])?.you?.status).toEqual({
      kind: 'turns_before',
      count: 2,
    });
  });

  it('counts in the server order: fewest goes on the live climb first, then running order', () => {
    const live = STORY_COMP_LIVE.categories[0];
    const goes: Record<string, number> = { 'story-entrant-1': 0, 'story-entrant-2': 2, 'story-entrant-5': 1 };
    const reordered = {
      ...live,
      upNow: 'story-entrant-1',
      upNext: ['story-entrant-5'],
      entrants: live.entrants.map((entrant) => ({
        ...entrant,
        goesOnLiveRung: goes[entrant.entrantUuid] ?? entrant.goesOnLiveRung,
      })),
    };
    const index = indexCategory(STORY_COMP_LIVE.comp.categories[0], reordered);
    expect(turnsBefore(index, 'story-entrant-1')).toBe(0);
    expect(turnsBefore(index, 'story-entrant-5')).toBe(1);
    // Ana runs second but has had two goes, so she follows Sara (running order 5, one go).
    expect(turnsBefore(index, 'story-entrant-2')).toBe(2);
    expect(turnsBefore(index, 'story-entrant-3')).toBeNull();
  });

  it('marks their rows', () => {
    const rows = build(STORY_COMP_LIVE, [STORY_MY_ENTRY])?.divisions.flatMap((division) => division.rows) ?? [];
    expect(rows.filter((row) => row.isViewer).map((row) => row.entrant.entrantUuid)).toEqual(['story-entrant-5']);
  });

  it('says out with the climb and grade they reached', () => {
    expect(build(STORY_COMP_LAST_LIFE, [entryAs('story-entrant-2')])?.you?.status).toEqual({
      kind: 'out',
      climbReached: 2,
      gradeReached: 'V4',
    });
  });

  it('says break while paused, and registered before the start', () => {
    expect(build(STORY_COMP_BREAK, [STORY_MY_ENTRY])?.you?.status.kind).toBe('break');
    expect(build(STORY_COMP_UPCOMING, [STORY_MY_ENTRY])?.you?.status.kind).toBe('registered');
  });

  it('gives their place once the category is over', () => {
    expect(build(STORY_COMP_FINISHED, [entryAs('story-entrant-1')])?.you?.status).toEqual({
      kind: 'done',
      place: 1,
      sharedPlace: false,
      divisionName: 'Open',
    });
  });

  it('knows when a category they entered is over', () => {
    expect(viewerHasFinishedCategory(STORY_COMP_FINISHED.comp, [STORY_MY_ENTRY])).toBe(true);
    expect(viewerHasFinishedCategory(STORY_COMP_LIVE.comp, [STORY_MY_ENTRY])).toBe(false);
    expect(viewerHasFinishedCategory(STORY_COMP_FINISHED.comp, [])).toBe(false);
  });
});
