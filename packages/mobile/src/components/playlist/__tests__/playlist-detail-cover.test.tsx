// @vitest-environment jsdom
import { createElement } from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistCoverRender } from '../../../lib/playlists/playlist-cover-board';

const ctrl = vi.hoisted(() => ({
  readyString: '111',
  covers: [] as Array<Record<string, unknown>>,
}));

vi.mock('../../../lib/playlists/cover-board-ready', () => ({
  useCoverBoardsReady: () => ctrl.readyString,
}));
vi.mock('../PlaylistCoverArt', () => ({
  PlaylistCoverArt: (props: Record<string, unknown>) => {
    ctrl.covers.push(props);
    return createElement('div', { 'data-testid': 'cover' });
  },
}));

import { PlaylistDetailCover } from '../PlaylistDetailCover';

// Real Homewall climbs on the Kilter Homewall 7x10.
const homewall = (climbUuid: string, frames: string): PlaylistCoverRender => ({
  climbUuid,
  frames,
  boardName: 'kilter',
  layoutId: 8,
  sizeId: 17,
  setIds: '26,27',
});
const CANDIDATES = [
  homewall('even-keel', 'p4131r44p4180r45p4186r43'),
  homewall('super-sweet', 'p4146r45p4150r45p4207r42'),
  homewall('heat-wave', 'p4180r42p4209r42p4211r43'),
];

function lastCover() {
  return ctrl.covers[ctrl.covers.length - 1];
}

beforeEach(() => {
  ctrl.readyString = '111';
  ctrl.covers = [];
});

describe('PlaylistDetailCover', () => {
  it('draws the first climb at the playlist screen’s size', () => {
    render(<PlaylistDetailCover coverId="p1" color="#0000FF" icon="🔥" candidates={CANDIDATES} pending={false} />);
    expect(lastCover()).toMatchObject({
      coverId: 'p1',
      color: '#0000FF',
      icon: '🔥',
      surface: 'detail',
      pending: false,
      coverClimbUuid: 'even-keel',
      coverBoardName: 'kilter',
      coverSizeId: 17,
      coverSetIds: '26,27',
    });
  });

  it('skips a climb whose board is not on the phone', () => {
    ctrl.readyString = '011';
    render(<PlaylistDetailCover coverId="p1" candidates={CANDIDATES} pending={false} />);
    expect(lastCover().coverClimbUuid).toBe('super-sweet');
  });

  it('moves on to the next climb when a render fails, then to the colour cover', () => {
    render(<PlaylistDetailCover coverId="p1" candidates={CANDIDATES} pending={false} />);
    const fail = (climbUuid: string) =>
      act(() => (lastCover().onRenderError as (climbUuid: string) => void)(climbUuid));
    fail('even-keel');
    expect(lastCover().coverClimbUuid).toBe('super-sweet');
    fail('super-sweet');
    expect(lastCover().coverClimbUuid).toBe('heat-wave');
    fail('heat-wave');
    expect(lastCover().coverClimbUuid).toBeUndefined();
  });

  it('tries a failed climb again once the climbs change', () => {
    const { rerender } = render(<PlaylistDetailCover coverId="p1" candidates={CANDIDATES} pending={false} />);
    act(() => (lastCover().onRenderError as (climbUuid: string) => void)('even-keel'));
    expect(lastCover().coverClimbUuid).toBe('super-sweet');
    // The editor moved a climb: new candidates, a clean slate.
    rerender(<PlaylistDetailCover coverId="p1" candidates={[...CANDIDATES].reverse()} pending={false} />);
    expect(lastCover().coverClimbUuid).toBe('heat-wave');
    rerender(<PlaylistDetailCover coverId="p1" candidates={CANDIDATES.slice(0, 1)} pending={false} />);
    expect(lastCover().coverClimbUuid).toBe('even-keel');
  });

  it('passes pending through while no climb is picked yet', () => {
    render(<PlaylistDetailCover coverId="p1" candidates={[]} pending />);
    expect(lastCover()).toMatchObject({ pending: true });
    expect(lastCover().coverClimbUuid).toBeUndefined();
  });
});
