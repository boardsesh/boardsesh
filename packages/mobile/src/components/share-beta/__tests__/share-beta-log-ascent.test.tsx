// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaClimbTarget } from '../../../lib/beta-attachment-route';

const state = vi.hoisted(() => ({
  pending: true,
  climb: undefined as
    | undefined
    | { frames: string; compatibleSizeIds: number[]; ascensionist_count: number; difficulty: string },
  form: vi.fn(),
}));
vi.mock('../../../lib/graphql/hooks', () => ({ useClimb: () => ({ data: state.climb, isPending: state.pending }) }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({
  renderBoardToPlaylistConfig: () => ({ layoutId: 3, sizeId: 9, setIds: [20] }),
  getBoardConfigForClimb: () => ({ layoutId: 3, sizeId: 9, setIds: [20] }),
}));
vi.mock('../../LogAscentSheet', () => ({
  LogAscentSheet: (props: unknown) => {
    state.form(props);
    return null;
  },
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <span>Loading climb</span> }));
import { ShareBetaLogAscentSheet } from '../ShareBetaLogAscentSheet';

const target: BetaClimbTarget = {
  boardType: 'moonboard',
  climbUuid: 'climb',
  climbName: 'Repeat',
  layoutId: 3,
  angle: 40,
  isMirror: false,
  isBenchmark: false,
  baseAscensionistCount: 1,
  frames: 'source-holds',
  renderBoard: { layoutId: 3, sizeId: 9, setIds: [20] },
};
const noop = () => {};
beforeEach(() => {
  state.pending = true;
  state.climb = undefined;
  state.form.mockReset();
});

describe('logging another ascent from beta', () => {
  it('waits for cold metadata before the logging form snapshots its board identity', () => {
    const { rerender } = render(
      <ShareBetaLogAscentSheet target={target} visible onClose={noop} onFullyDismissed={noop} />,
    );
    expect(state.form).not.toHaveBeenCalled();
    state.pending = false;
    state.climb = { frames: 'required-holds', compatibleSizeIds: [9], ascensionist_count: 42, difficulty: 'V5' };
    rerender(<ShareBetaLogAscentSheet target={target} visible onClose={noop} onFullyDismissed={noop} />);
    expect(state.form).toHaveBeenCalledWith(
      expect.objectContaining({
        climb: { boardType: 'moonboard', layoutId: 3, frames: 'required-holds', compatibleSizeIds: [9] },
        baseAscensionistCount: 42,
        sizeId: 9,
        setIds: '20',
      }),
    );
  });

  it('retains source hold identity when metadata is unavailable', () => {
    state.pending = false;
    render(<ShareBetaLogAscentSheet target={target} visible onClose={noop} onFullyDismissed={noop} />);
    expect(state.form).toHaveBeenCalledWith(
      expect.objectContaining({ climb: expect.objectContaining({ frames: 'source-holds' }) }),
    );
  });

  it('keeps the source Woods size when the metadata read fails', () => {
    state.pending = false;
    render(
      <ShareBetaLogAscentSheet
        target={{ ...target, boardType: 'woods' }}
        visible
        onClose={noop}
        onFullyDismissed={noop}
      />,
    );
    expect(state.form).toHaveBeenCalledWith(
      expect.objectContaining({ climb: expect.objectContaining({ compatibleSizeIds: [9] }) }),
    );
  });
});
