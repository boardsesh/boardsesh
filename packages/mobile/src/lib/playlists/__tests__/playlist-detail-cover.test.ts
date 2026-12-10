// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistRenderBoard } from '../use-playlist-render-board';

const ctrl = vi.hoisted(() => ({ scope: 1 }));
vi.mock('../../../hooks/use-privacy-scoped-state', () => ({ usePrivacyCredentialScope: () => ctrl.scope }));

import {
  DETAIL_COVER_WALK_CAP,
  playlistDetailCoverCandidates,
  usePlaylistDetailCover,
  type DetailCoverRow,
  type UsePlaylistDetailCoverOptions,
} from '../playlist-detail-cover';

// Kilter Homewall 7x10 at 40°, the board of the Discover fixtures.
const HOMEWALL: PlaylistRenderBoard = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 40 };
// Real Homewall climbs: Even Keel, super sweet, Heat Wave.
const EVEN_KEEL: DetailCoverRow = {
  uuid: 'even-keel',
  frames: 'p4131r44p4180r45p4186r43p4246r43p4298r43p4301r43p4352r42p4361r43p4378r45p4382r42p4408r45p4413r43',
  layoutId: 8,
  boardType: 'kilter',
  compatibleSizeIds: [17],
};
const SUPER_SWEET: DetailCoverRow = {
  uuid: 'super-sweet',
  frames: 'p4146r45p4150r45p4207r42p4208r42p4213r43p4241r43p4295r45p4334r44p4360r43p4411r45',
  layoutId: 8,
  boardType: 'kilter',
  compatibleSizeIds: [17],
};
const HEAT_WAVE: DetailCoverRow = {
  uuid: 'heat-wave',
  frames: 'p4180r42p4209r42p4211r43p4262r45p4270r43p4301r43p4330r43p4362r43p4363r44p4414r45',
  layoutId: 8,
  boardType: 'kilter',
  compatibleSizeIds: [17],
};

function uuids(rows: readonly { climbUuid: string }[]): string[] {
  return rows.map((row) => row.climbUuid);
}

describe('playlistDetailCoverCandidates', () => {
  it('keeps the list order and draws each climb on the climber’s board when it fits', () => {
    const candidates = playlistDetailCoverCandidates([EVEN_KEEL, SUPER_SWEET], 'kilter', HOMEWALL);
    expect(uuids(candidates)).toEqual(['even-keel', 'super-sweet']);
    expect(candidates[0]).toMatchObject({ boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27' });
  });

  it('skips drafts, unlisted and hidden climbs where the row says so, as the server cover does', () => {
    const rows = [
      { ...EVEN_KEEL, uuid: 'draft', is_draft: true },
      { ...EVEN_KEEL, uuid: 'unlisted', is_listed: false },
      { ...EVEN_KEEL, uuid: 'hidden', is_hidden: true },
      SUPER_SWEET,
    ];
    expect(uuids(playlistDetailCoverCandidates(rows, 'kilter', HOMEWALL))).toEqual(['super-sweet']);
  });

  it('treats an online row, which carries no flags, as drawable', () => {
    const online: DetailCoverRow = { ...EVEN_KEEL, is_draft: null, is_hidden: undefined, is_listed: null };
    expect(uuids(playlistDetailCoverCandidates([online], 'kilter', HOMEWALL))).toEqual(['even-keel']);
  });

  it('skips a climb on another board type, with no holds, or with no layout', () => {
    const rows = [
      { ...EVEN_KEEL, uuid: 'tension', boardType: 'tension' },
      { ...EVEN_KEEL, uuid: 'no-holds', frames: '' },
      { ...EVEN_KEEL, uuid: 'no-layout', layoutId: null },
      HEAT_WAVE,
    ];
    expect(uuids(playlistDetailCoverCandidates(rows, 'kilter', HOMEWALL))).toEqual(['heat-wave']);
  });

  it('walks only the first 12 rows', () => {
    const drafts = Array.from({ length: DETAIL_COVER_WALK_CAP }, (_, index) => ({
      ...EVEN_KEEL,
      uuid: `draft-${index}`,
      is_draft: true,
    }));
    expect(playlistDetailCoverCandidates([...drafts, SUPER_SWEET], 'kilter', HOMEWALL)).toHaveLength(0);
    expect(uuids(playlistDetailCoverCandidates([...drafts.slice(1), SUPER_SWEET], 'kilter', HOMEWALL))).toEqual([
      'super-sweet',
    ]);
  });

  it('draws nothing for Woods without sizes or an unknown board', () => {
    const woods = { ...EVEN_KEEL, boardType: 'woods', compatibleSizeIds: null };
    expect(playlistDetailCoverCandidates([woods], 'woods', null)).toHaveLength(0);
    expect(playlistDetailCoverCandidates([{ ...EVEN_KEEL, boardType: undefined }], 'not-a-board', null)).toHaveLength(
      0,
    );
  });
});

function options(overrides: Partial<UsePlaylistDetailCoverOptions>): UsePlaylistDetailCoverOptions {
  return { rows: [], inOwnOrder: true, boardType: 'kilter', activeBoard: HOMEWALL, loading: false, ...overrides };
}

describe('usePlaylistDetailCover', () => {
  beforeEach(() => {
    ctrl.scope = 1;
  });

  it('is pending while the first page loads, then draws its first climb', () => {
    const { result, rerender } = renderHook((props: UsePlaylistDetailCoverOptions) => usePlaylistDetailCover(props), {
      initialProps: options({ loading: true }),
    });
    expect(result.current).toEqual({ candidates: [], pending: true });
    rerender(options({ rows: [EVEN_KEEL, SUPER_SWEET] }));
    expect(uuids(result.current.candidates)).toEqual(['even-keel', 'super-sweet']);
    expect(result.current.pending).toBe(false);
  });

  it('is not pending once a page with nothing to draw has landed', () => {
    const { result } = renderHook(() => usePlaylistDetailCover(options({ rows: [] })));
    expect(result.current).toEqual({ candidates: [], pending: false });
  });

  it('keeps its climb under a sort or filter, and the own order re-picks it', () => {
    const { result, rerender } = renderHook((props: UsePlaylistDetailCoverOptions) => usePlaylistDetailCover(props), {
      initialProps: options({ rows: [EVEN_KEEL, SUPER_SWEET] }),
    });
    rerender(options({ rows: [HEAT_WAVE, EVEN_KEEL], inOwnOrder: false }));
    expect(uuids(result.current.candidates)).toEqual(['even-keel', 'super-sweet']);
    // The editor moved Heat Wave to the top.
    rerender(options({ rows: [HEAT_WAVE, EVEN_KEEL, SUPER_SWEET], inOwnOrder: true }));
    expect(uuids(result.current.candidates)).toEqual(['heat-wave', 'even-keel', 'super-sweet']);
  });

  it('takes a sorted page when that is the first to land, and keeps it', () => {
    const { result, rerender } = renderHook((props: UsePlaylistDetailCoverOptions) => usePlaylistDetailCover(props), {
      initialProps: options({ rows: [HEAT_WAVE], inOwnOrder: false }),
    });
    expect(uuids(result.current.candidates)).toEqual(['heat-wave']);
    rerender(options({ rows: [SUPER_SWEET], inOwnOrder: false }));
    expect(uuids(result.current.candidates)).toEqual(['heat-wave']);
  });

  it('fills an empty pick from a later sorted page', () => {
    const { result, rerender } = renderHook((props: UsePlaylistDetailCoverOptions) => usePlaylistDetailCover(props), {
      initialProps: options({ rows: [] }),
    });
    rerender(options({ rows: [SUPER_SWEET], inOwnOrder: false }));
    expect(uuids(result.current.candidates)).toEqual(['super-sweet']);
  });

  it('keeps the same array when a next page lands, so the cover re-renders nothing', () => {
    // A full first page: the walk only reads its first 12 rows.
    const firstPage = Array.from({ length: DETAIL_COVER_WALK_CAP }, (_, index) => ({
      ...EVEN_KEEL,
      uuid: `climb-${index}`,
    }));
    const { result, rerender } = renderHook((props: UsePlaylistDetailCoverOptions) => usePlaylistDetailCover(props), {
      initialProps: options({ rows: firstPage }),
    });
    const first = result.current;
    expect(first.candidates).toHaveLength(DETAIL_COVER_WALK_CAP);
    rerender(options({ rows: [...firstPage, SUPER_SWEET, HEAT_WAVE] }));
    expect(result.current).toBe(first);
    expect(result.current.candidates).toBe(first.candidates);
  });

  it('drops the kept climbs when the signed-in account changes', () => {
    const { result, rerender } = renderHook((props: UsePlaylistDetailCoverOptions) => usePlaylistDetailCover(props), {
      initialProps: options({ rows: [EVEN_KEEL] }),
    });
    ctrl.scope = 2;
    // The new account's rows have not landed; a sort was on screen.
    rerender(options({ rows: [], inOwnOrder: false, loading: true }));
    expect(result.current).toEqual({ candidates: [], pending: true });
  });

  it('draws the colour cover with no board type', () => {
    const { result } = renderHook(() => usePlaylistDetailCover(options({ rows: [EVEN_KEEL], boardType: null })));
    expect(result.current.candidates).toHaveLength(0);
  });
});
