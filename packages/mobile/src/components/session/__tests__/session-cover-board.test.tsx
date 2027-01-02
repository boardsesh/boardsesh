// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionDetailTick } from '@boardsesh/shared-schema';

const { room } = vi.hoisted(() => ({
  room: { lay: null as null | ((event: unknown) => void), plates: [] as Record<string, unknown>[] },
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children, onLayout }: { children?: React.ReactNode; onLayout: (event: unknown) => void }) => {
    room.lay = onLayout;
    return <div data-testid="room">{children}</div>;
  },
}));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({
  describeTickRow: () => ({ board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' } }),
}));
vi.mock('../../home/cards/home-card-climb', () => ({
  useCardRender: ({ frames }: { frames: string | null }) => (frames ? { frames } : null),
  useCardAspect: () => 0.5,
}));
vi.mock('../../playlist/CoverPlate', () => ({
  CoverPlate: (props: Record<string, unknown>) => {
    room.plates.push(props);
    return null;
  },
}));

import { SessionCoverBoard } from '../SessionCoverBoard';

const tick = (changes: Partial<SessionDetailTick>) =>
  ({ climbUuid: 'climb', climbName: 'Slab Dog', frames: 'p1r12', isMirror: false, ...changes }) as SessionDetailTick;
const measure = (width: number) => act(() => room.lay?.({ nativeEvent: { layout: { width } } }));

afterEach(() => {
  cleanup();
  room.plates = [];
});

describe('the board on a cover', () => {
  it('is as large as its room, and as the climb was done', () => {
    render(<SessionCoverBoard tick={tick({ isMirror: true })} height={160} align="center" />);
    measure(200);
    expect(room.plates.at(-1)).toMatchObject({ mirrored: true, plate: { left: 60, top: 0, width: 80, height: 160 } });
    measure(40);
    expect(room.plates.at(-1)).toMatchObject({ plate: { left: 0, top: 40, width: 40, height: 80 } });
  });

  it('takes no room for a climb that can not be drawn', () => {
    render(<SessionCoverBoard tick={tick({ frames: null })} height={160} />);
    expect(screen.queryByTestId('room')).toBeNull();
  });
});
