import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TFunction } from 'i18next';
import type { GymPagePickRow } from '@boardsesh/graphql/operations';

/**
 * "New here?" on the www gym page (docs/product/gym-picks.md). Three rules are
 * worth a test: a staff-only "Private now" row never reaches the public page, a
 * regular (`shownToViewer` false) gets no section, and a failed read costs the
 * page this section and nothing else. Signed out, the read goes through the
 * shared data cache; signed in, it does not.
 */

vi.mock('server-only', () => ({}));
const translate = (key: string, options?: Record<string, unknown>) =>
  options ? `${key}:${JSON.stringify(options)}` : key;
const t = translate as unknown as TFunction;
const executeAuthenticatedGraphQL = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/graphql/server-graphql', () => ({ executeAuthenticatedGraphQL }));
const cachedRead = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/graphql/server-cached-client', () => ({
  createCachedGraphQLQuery: (document: unknown) => async (variables?: unknown) => cachedRead(document, variables),
}));
// The real anchor a server render emits, without the router a LocaleLink needs.
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: React.forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }>(
    function LocaleLinkStub({ prefetch: _prefetch, ...props }, ref) {
      return <a ref={ref} {...props} />;
    },
  ),
}));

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

const rateLimited = () =>
  Object.assign(new Error('Rate limit exceeded'), {
    response: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATE_LIMITED' } }] },
  });

beforeEach(() => {
  executeAuthenticatedGraphQL.mockReset();
  cachedRead.mockReset();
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

  it('keeps the same list picked for two boards as two rows', () => {
    const tension = { uuid: 'board-tension', name: 'Tension', boardType: 'tension' };
    const picks = climberGymPicks(
      [pick({ name: 'Warm-ups', position: 0 }), pick({ name: 'Warm-ups', position: 1, board: tension })],
      VISIBLE,
      'Boulderwelt',
    );
    expect(picks.map((row) => [row.playlistUuid, row.boardName])).toEqual([
      ['list-Warm-ups', 'Kilter'],
      ['list-Warm-ups', 'Tension'],
    ]);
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

  it('prints one grade when the band starts and ends on the same grade', () => {
    const rows = [
      pick({
        name: 'V3s',
        position: 0,
        playlist: {
          uuid: 'list-v3',
          name: 'V3s',
          boardType: 'kilter',
          climbCount: 1,
          gradeSummary: { p10Difficulty: 16, p90Difficulty: 16 },
        },
      }),
    ];
    const text = walk(GymPagePicks({ rows, visibleBoardUuids: VISIBLE, gymName: 'Boulderwelt', t }), () => undefined);
    const meta = text.find((line) => line.startsWith('Kilter · '));
    expect(meta).toBe('Kilter · gymPage.picks.climbCount:{"count":1} · V3');
  });

  it('renders one row per board when the same list is picked for two boards', () => {
    const tension = { uuid: 'board-tension', name: 'Tension', boardType: 'tension' };
    const rows = [pick({ name: 'Warm-ups', position: 0 }), pick({ name: 'Warm-ups', position: 1, board: tension })];
    const html = renderToStaticMarkup(GymPagePicks({ rows, visibleBoardUuids: VISIBLE, gymName: 'Boulderwelt', t }));
    expect(html.match(/href="\/playlists\/list-Warm-ups"/g)).toHaveLength(2);
  });

  it('puts every pick anchor and its href in the server HTML', () => {
    const rows = [pick({ name: 'Warm-ups', position: 0 }), pick({ name: 'Crimps', position: 1 })];
    const html = renderToStaticMarkup(GymPagePicks({ rows, visibleBoardUuids: VISIBLE, gymName: 'Boulderwelt', t }));
    expect(html).toMatch(/<a [^>]*href="\/playlists\/list-Warm-ups"[^>]*>Warm-ups<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/playlists\/list-Crimps"[^>]*>Crimps<\/a>/);
    expect(html).toContain('gymPage.picks.heading');
  });

  it('renders nothing for a regular, even when the list is public', () => {
    const tree = GymPagePicks({
      rows: [pick({ name: 'Warm-ups', position: 0, shownToViewer: false, isVisibleToClimbers: true })],
      visibleBoardUuids: VISIBLE,
      gymName: 'Boulderwelt',
      t,
    });
    expect(tree).toBeNull();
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
  it('reads a signed-in viewer uncached, with their token', async () => {
    executeAuthenticatedGraphQL.mockResolvedValue({ gymPicks: [pick({ name: 'Warm-ups', position: 0 })] });

    const rows = await fetchGymPicks('gym-uuid', 'token-1');

    expect(rows).toHaveLength(1);
    expect(executeAuthenticatedGraphQL).toHaveBeenCalledWith(
      expect.stringContaining('gymPicks'),
      { gymUuid: 'gym-uuid' },
      'token-1',
    );
    expect(cachedRead).not.toHaveBeenCalled();
  });

  it('reads a signed-out visitor through the shared cache, keyed on the gym', async () => {
    cachedRead.mockResolvedValue({ gymPicks: [pick({ name: 'Warm-ups', position: 0 })] });

    const rows = await fetchGymPicks('gym-uuid', undefined);

    expect(rows).toHaveLength(1);
    expect(cachedRead).toHaveBeenCalledWith(expect.stringContaining('gymPicks'), { gymUuid: 'gym-uuid' });
    expect(executeAuthenticatedGraphQL).not.toHaveBeenCalled();
  });

  it('turns a rate-limited signed-out read into no picks instead of an error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cachedRead.mockRejectedValue(rateLimited());

    await expect(fetchGymPicks('gym-uuid', undefined)).resolves.toEqual([]);
    consoleError.mockRestore();
  });

  it('turns a failed signed-in read into no picks instead of an error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    executeAuthenticatedGraphQL.mockRejectedValue(new Error('Cannot query field "gymPicks" on type "Query"'));

    await expect(fetchGymPicks('gym-uuid', 'token-1')).resolves.toEqual([]);
    consoleError.mockRestore();
  });
});
