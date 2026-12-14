import React from 'react';
import { describe, it, expect, vi } from 'vite-plus/test';
import { renderToString } from 'react-dom/server';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type { BoardImageDetails, Climb } from '@/app/lib/types';
import { LIST_ROW_HEIGHT } from '@/app/lib/climb-list-constants';
import StaticClimbList from '../static-climb-list';

/**
 * The headline verify for W-12: the *first* render — the one the crawler and
 * the HTML response see — already contains real climb anchors.
 *
 * `@tanstack/react-virtual` is deliberately NOT mocked here. The whole SSR
 * mechanism is the `initialRect` the list hands `useWindowVirtualizer`: without
 * it `getVirtualItems()` returns `[]` on the server and the HTML carries zero
 * links. A mocked virtualizer would make this test pass no matter what.
 */
vi.mock('next/navigation', () => ({
  usePathname: () => '/playlists/some-uuid',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

// Renders only the image priority it was asked for, so the first-row priority is readable off the HTML.
vi.mock('@/app/components/board-renderer/board-image-layers', () => ({
  default: ({ fetchPriority }: { fetchPriority?: string }) => <i data-fetch-priority={fetchPriority ?? 'auto'} />,
}));
vi.mock('@/app/components/climb-card/climb-title', () => ({
  default: ({ climb }: { climb: { name?: string } }) => <span>{climb.name}</span>,
}));

function makeClimb(index: number): Climb {
  return {
    uuid: `CLIMB${index}`,
    name: `Test Boulder ${index}`,
    setter_username: 'setter',
    description: '',
    frames: `p${index}r14`,
    angle: 40,
    ascensionist_count: 5,
    difficulty: 'V4',
    quality_average: '3.0',
    stars: 0,
    difficulty_error: '0.5',
    benchmark_difficulty: null,
  } as Climb;
}

function makeBoardDetails(): BoardImageDetails {
  return {
    board_name: 'kilter',
    layout_id: 1,
    size_id: 10,
    set_ids: [1, 20],
    backgroundImagePaths: [],

    boardHeight: 100,
    boardWidth: 100,
  } as BoardImageDetails;
}

const twentyClimbs = Array.from({ length: 20 }, (_, index) => makeClimb(index));
const fiftyClimbs = Array.from({ length: 50 }, (_, index) => makeClimb(index));

function renderListToString() {
  return renderToString(
    <StaticClimbList
      climbs={twentyClimbs}
      boardDetails={makeBoardDetails()}
      isFetching={false}
      hasMore={false}
      onLoadMore={() => {}}
    />,
  );
}

describe('StaticClimbList server render', () => {
  it.each([false, true])('keeps physical-board links in the server HTML with virtualize=%s', (virtualize) => {
    const html = renderToString(
      <StaticClimbList
        climbs={twentyClimbs}
        boardDetails={makeBoardDetails()}
        boardSlug="gym-wall"
        virtualize={virtualize}
      />,
    );
    expect(html).toContain('href="/b/gym-wall/40/view/test-boulder-0-CLIMB0"');
    expect(html).not.toMatch(/href="\/kilter\//);
  });

  it('emits real climb anchors in the server HTML', () => {
    const html = renderListToString();
    const anchors = html.match(/href="\/kilter\//g) ?? [];
    expect(anchors.length).toBeGreaterThanOrEqual(8);
  });

  it('points the first anchor at the canonical config-tuple view URL', () => {
    const html = renderListToString();
    expect(html).toContain('href="/kilter/original/12x12-square/screw_bolt/40/view/test-boulder-0-CLIMB0"');
  });

  /**
   * The front door's own bar. `virtualize={false}` exists because the
   * virtualized path emits only a 375x812-worth of rows on the server (~18),
   * and #4369's DoD is >=50 crawlable climb links on a fixed, ?page-paginated
   * page of exactly 50 rows.
   */
  it('emits every one of 50 climb anchors with virtualize={false}', () => {
    const html = renderToString(
      <StaticClimbList climbs={fiftyClimbs} boardDetails={makeBoardDetails()} virtualize={false} />,
    );

    const anchors = html.match(/href="\/kilter\/[^"]*\/view\/[^"]*"/g) ?? [];
    expect(anchors.length).toBeGreaterThanOrEqual(50);
    // Non-vacuous: the LAST row is present, not just the virtualizer's window.
    expect(html).toContain('/view/test-boulder-49-CLIMB49');
  });

  /**
   * Zero behaviour change for the virtualized consumers. The same 50 climbs
   * through the default path still emit a windowed subset — if this ever
   * matched the static count, `virtualize` would have stopped meaning anything
   * and `multiboard-climb-list` / `session-detail-content` would have silently
   * lost their windowing.
   */
  it('leaves the default virtualized path windowed', () => {
    const html = renderToString(
      <StaticClimbList
        climbs={fiftyClimbs}
        boardDetails={makeBoardDetails()}
        isFetching={false}
        hasMore={false}
        onLoadMore={() => {}}
      />,
    );

    const anchors = html.match(/href="\/kilter\/[^"]*\/view\/[^"]*"/g) ?? [];
    expect(anchors.length).toBeGreaterThanOrEqual(8);
    expect(anchors.length).toBeLessThan(50);
  });

  /**
   * The negative control that makes the two assertions above non-vacuous:
   * drive the same virtualizer with the same options *minus* `initialRect` and
   * show that the server window collapses to nothing. If someone deletes that
   * option from the list, the anchors go with it.
   */
  it('produces no server-side rows at all without initialRect', () => {
    let withRect = -1;
    let withoutRect = -1;

    function Probe({ withInitialRect }: { withInitialRect: boolean }) {
      const virtualizer = useWindowVirtualizer({
        count: twentyClimbs.length,
        estimateSize: () => LIST_ROW_HEIGHT,
        overscan: 10,
        getItemKey: (index) => twentyClimbs[index]?.uuid ?? index,
        ...(withInitialRect ? { initialRect: { width: 375, height: 812 } } : {}),
      });
      const count = virtualizer.getVirtualItems().length;
      if (withInitialRect) {
        withRect = count;
      } else {
        withoutRect = count;
      }
      return null;
    }

    renderToString(<Probe withInitialRect />);
    renderToString(<Probe withInitialRect={false} />);

    expect(withoutRect).toBe(0);
    expect(withRect).toBeGreaterThan(0);
  });
});

it('renders the supplied SSR crop in the first public row', () => {
  const html = renderToString(
    <StaticClimbList
      climbs={[makeClimb(0)]}
      boardDetails={makeBoardDetails()}
      virtualize={false}
      thumbnailCropsByClimb={{ CLIMB0: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 } }}
    />,
  );
  expect(html).toContain('data-testid="climb-thumbnail-crop"');
  expect(html).toContain('href="/kilter/');
});

it('keeps the initial virtual window in document flow before JavaScript can measure responsive rows', () => {
  const html = renderToString(<StaticClimbList climbs={fiftyClimbs} boardDetails={makeBoardDetails()} />);
  const container = document.createElement('div');
  container.innerHTML = html;
  const rows = [...container.querySelectorAll<HTMLElement>('[data-index]')];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThan(fiftyClimbs.length);
  for (const row of rows) {
    expect(row.style.position).not.toBe('absolute');
    expect(row.style.transform).toBe('');
  }
  expect(rows[0].parentElement?.style.height).toBe('');
});

it("asks for the first row's thumbnail at high priority, unless the page has bigger art above the list", () => {
  const priorities = (html: string) => [...html.matchAll(/data-fetch-priority="(\w+)"/g)].map((match) => match[1]);

  const byDefault = renderToString(
    <StaticClimbList climbs={twentyClimbs} boardDetails={makeBoardDetails()} virtualize={false} />,
  );
  expect(priorities(byDefault)[0]).toBe('high');
  expect(priorities(byDefault).filter((priority) => priority === 'high')).toHaveLength(1);

  const yielding = renderToString(
    <StaticClimbList
      climbs={twentyClimbs}
      boardDetails={makeBoardDetails()}
      virtualize={false}
      prioritizeFirstRow={false}
    />,
  );
  expect(priorities(yielding)).toHaveLength(20);
  expect(priorities(yielding)).not.toContain('high');
});
