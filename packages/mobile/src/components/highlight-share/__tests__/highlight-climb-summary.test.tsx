// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClimbHighlight } from '../../../lib/climb-share-target';
import { HighlightBoardThumbnail, HighlightClimbSummary } from '../HighlightClimbSummary';

const thumbnail = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, { board, angle }: { board: string; angle: number }) => `${board} · ${angle}°`,
  }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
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
const climb = { name: 'Boulders on Shoulders', frames: 'p1145r15p1146r12' };

afterEach(() => {
  cleanup();
  thumbnail.mockClear();
});

describe('HighlightClimbSummary', () => {
  it('shows the local climb and draws its shared board in the selected orientation', () => {
    render(<HighlightClimbSummary target={target} climb={climb} />);
    expect(screen.getByText(climb.name)).toBeTruthy();
    expect(screen.getByText('Kilter Homewall · 35°')).toBeTruthy();
    expect(thumbnail).toHaveBeenCalledWith(
      expect.objectContaining({
        climbUuid: target.id,
        boardName: target.boardType,
        layoutId: target.layoutId,
        sizeId: target.sizeId,
        setIds: target.setIds,
        frames: climb.frames,
        mirrored: true,
      }),
    );
  });

  it('keeps the summary readable without showing an empty board when frames are missing', () => {
    render(<HighlightClimbSummary target={target} climb={{ ...climb, frames: '' }} />);
    expect(screen.getByText(climb.name)).toBeTruthy();
    expect(thumbnail).not.toHaveBeenCalled();
  });
});

describe('HighlightBoardThumbnail', () => {
  it('accepts smaller artwork samples without losing the current board or orientation', () => {
    const size = { width: 18, height: 25 };
    render(<HighlightBoardThumbnail target={target} climb={climb} size={size} />);
    expect(thumbnail).toHaveBeenCalledWith(expect.objectContaining({ size, frames: climb.frames, mirrored: true }));
  });
});
