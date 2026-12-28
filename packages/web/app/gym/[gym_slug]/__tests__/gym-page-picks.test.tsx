import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import React from 'react';
import type { TFunction } from 'i18next';
import type { GymPagePickRow } from '@boardsesh/graphql/operations';

/**
 * "New here?" on the www gym page (docs/product/gym-picks.md). Three rules are
 * worth a test: a staff-only "Private now" row never reaches the public page, a
 * regular (`shownToViewer` false) gets no section, and a failed read costs the
 * page this section and nothing else.
 */

vi.mock('server-only', () => ({}));
const translate = (key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${JSON.stringify(options)}` : key;
const t = translate as unknown as TFunction;
const executeAuthenticatedGraphQL = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/graphql/server-graphql', () => ({ executeAuthenticatedGraphQL }));

const { climberGymPicks, gymPickHref } = await import('../gym-page-picks-logic');
const GymPagePicks = (await import('../gym-page-picks')).default;
const { fetchGymPicks } = await import('../gym-page-data');

function pick(overrides: Partial<GymPagePickRow> & { name: string; position: number }): GymPagePickRow {
  const { name, ...rest } = overrides;
  return {
    isVisibleToClimbers: true,
    shownToViewer: true,
    board: { uuid: 'board-kilter', name: 'Boulderwelt - Kilter', boardType: 'kilter' },
    playlist: {
      uuid: `list-${name}`,
      name,
      boardType: 'kilter',
      climbCount: 24,
      gradeSummary: null,
    },
    ...rest,
  };
}

/** Every element and string in a rendered-but-not-mounted tree. */
function walk(node: React.ReactNode, visit: (element: React.ReactElement) => void, text: string[] = []): string[] {
  if (typeof node === 'string') {
    text.push(node);
  } else if (Array.isArray(node)) {
    node.forEach((child) => walk(child, visit, text));
  } else if (React.isValidElement(node)) {
    visit(node);
    walk((node.props as { children?: React.ReactNode }).children, visit, text);
  }
  return text;
}

const VISIBLE = ['board-kilter', 'board-tension'];

beforeEach(() => {
  executeAuthenticatedGraphQL.mockReset();
});

describe('climberGymPicks', () => {
  it("keeps the gym's order and names the board without the gym prefix", () => {
    const picks = climberGymPicks(
      [pick({ name: 'Second', position: 1 }), pick({ name: 'First', position: 0 })],
      VISIBLE,
      'Boulderwelt',
    );
    expect(picks.map((row) => row.playlistName)).toEqual(['First', 'Second']);
    expect(picks[0]?.boardName).toBe('Kilter');
  });

  it('never shows a staff-only "Private now" row', () => {
    const picks = climberGymPicks(
      [pick({ name: 'Public', position: 0 }), pick({ name: 'Private now', position: 1, isVisibleToClimbers: false })],
      VISIBLE,
      'Boulderwelt',
    );
    expect(picks.map((row) => row.playlistName)).toEqual(['Public']);
  });

  it('shows nothing to a regular at this gym', () => {
    expect(climberGymPicks([pick({ name: 'Warm-ups', position: 0, shownToViewer: false })], VISIBLE, 'B')).toEqual([]);
  });

  it('drops a pick whose board the page does not list', () => {
    const hidden = pick({
      name: 'Quantum list',
      position: 0,
      board: { uuid: 'board-quantum', name: 'Quantum', boardType: 'quantum' },
    });
    expect(climberGymPicks([hidden], VISIBLE, 'Boulderwelt')).toEqual([]);
  });

  it("links to the list's public page", () => {
    expect(gymPickHref({ playlistUuid: 'list-1' })).toBe('/playlists/list-1');
  });
});

describe('GymPagePicks', () => {
  it('renders each pick as a real link with its board, climb count and grade band', () => {
    const rows = [
      pick({
        name: 'Warm-ups',
        position: 0,
        playlist: {
          uuid: 'list-warm',
          name: 'Warm-ups',
          boardType: 'kilter',
          climbCount: 12,
          gradeSummary: { p10Difficulty: 16, p90Difficulty: 20 },
        },
      }),
    ];
    const tree = GymPagePicks({ rows, visibleBoardUuids: VISIBLE, gymName: 'Boulderwelt', t });

    const hrefs: string[] = [];
    const text = walk(tree, (element) => {
      const href = (element.props as { href?: unknown }).href;
      if (typeof href === 'string') {
        hrefs.push(href);
      }
    });

    expect(hrefs).toEqual(['/playlists/list-warm']);
    expect(text).toContain('gymPage.picks.heading');
    expect(text).toContain('Warm-ups');
    const meta = text.find((line) => line.startsWith('Kilter · '));
    expect(meta).toContain('gymPage.picks.climbCount:{"count":12}');
    expect(meta).toContain('gymPage.picks.gradeBand');
  });

  it('renders nothing when no pick is for this viewer', () => {
    const tree = GymPagePicks({
      rows: [pick({ name: 'Private now', position: 0, isVisibleToClimbers: false })],
      visibleBoardUuids: VISIBLE,
      gymName: 'Boulderwelt',
      t,
    });
    expect(tree).toBeNull();
  });
});

describe('fetchGymPicks', () => {
  it('reads the picks with the viewer token', async () => {
    executeAuthenticatedGraphQL.mockResolvedValue({ gymPicks: [pick({ name: 'Warm-ups', position: 0 })] });

    const rows = await fetchGymPicks('gym-uuid', 'token-1');

    expect(rows).toHaveLength(1);
    expect(executeAuthenticatedGraphQL).toHaveBeenCalledWith(
      expect.stringContaining('gymPicks'),
      { gymUuid: 'gym-uuid' },
      'token-1',
    );
  });

  it('turns a failed read into no picks instead of an error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    executeAuthenticatedGraphQL.mockRejectedValue(new Error('Cannot query field "gymPicks" on type "Query"'));

    await expect(fetchGymPicks('gym-uuid', undefined)).resolves.toEqual([]);
    consoleError.mockRestore();
  });
});
