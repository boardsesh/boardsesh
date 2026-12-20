// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClimbHighlight } from '../../../lib/climb-share-target';
import { HighlightBoardThumbnail } from '../HighlightBoardThumbnail';

const thumbnail = vi.hoisted(() => vi.fn());

vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: (props: unknown) => {
    thumbnail(props);
    return null;
  },
}));

const target: ClimbHighlight = {
  kind: 'climb',
  id: 'climb-1',
  boardType: 'kilter',
  layoutId: 8,
  sizeId: 25,
  setIds: '17,18',
  mirrored: true,
  angle: 35,
};
const frames = 'p1145r15p1146r12';
const size = { width: 26, height: 36 };

afterEach(() => {
  cleanup();
  thumbnail.mockClear();
});

describe('HighlightBoardThumbnail', () => {
  it('renders the current board and orientation in the style picker', () => {
    render(<HighlightBoardThumbnail target={target} frames={frames} size={size} />);
    expect(thumbnail).toHaveBeenCalledWith(
      expect.objectContaining({
        climbUuid: target.id,
        boardName: target.boardType,
        layoutId: target.layoutId,
        sizeId: target.sizeId,
        setIds: target.setIds,
        frames,
        size,
        mirrored: true,
      }),
    );
  });

  it('omits the thumbnail when frames are missing', () => {
    render(<HighlightBoardThumbnail target={target} frames="" size={size} />);
    expect(thumbnail).not.toHaveBeenCalled();
  });
});
