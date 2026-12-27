// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClimbHeadingProps } from '../ClimbHeading';

const board = vi.hoisted(() => ({ now: {} as object }));
type Header = { group: { project: { boardName: string } }; Heading: (props: ClimbHeadingProps) => ReactNode };
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-board-preview-climb', () => ({ useBoardPreviewClimb: () => board.now }));
vi.mock('../../../hooks/use-display-grade', () => ({
  useDisplayGrade: () => ({ resolveGrade: () => ({ label: '' }) }),
}));
vi.mock('../ClimbHeading', () => ({
  ClimbHeadingView: ({ name }: { name: string }) => <p>{name}</p>,
  ClimbPicture: () => null,
}));
vi.mock('../ReviewGroupHeader', () => ({
  ReviewGroupHeader: ({ group, Heading }: Header) => (
    <div data-testid={group.project.boardName}>
      <Heading project={group.project as ClimbHeadingProps['project']} detail="" />
    </div>
  ),
}));
vi.mock('../ReviewRow', () => ({ ReviewRow: () => <p>row</p> }));
vi.mock('../ReviewSkeleton', () => ({ SkeletonPiles: () => <p>skeleton</p> }));

const { ImportPreview } = await import('../ImportPreview');
const preview = { frames: 'p1r12', boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8', angle: 35 };
const mine = { status: 'ready', preview, climb: { uuid: 'mine', name: 'Night Shift', angle: 35 } };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('draws a climb from the board they climb on', () => {
  board.now = { status: 'loading', preview: null, climb: null };
  const { rerender } = render(<ImportPreview />);
  screen.getByText('skeleton');
  board.now = mine;
  rerender(<ImportPreview />);
  screen.getByTestId('tension');
  screen.getByText('Night Shift');
  expect(screen.getAllByText('row')).toHaveLength(2);
});

it('draws the example for somebody without a board, or when theirs takes too long, and keeps it', () => {
  board.now = { status: 'unavailable', preview: null, climb: null };
  render(<ImportPreview />);
  screen.getByText('No. 15');
  cleanup();
  board.now = { status: 'loading', preview: null, climb: null };
  const { rerender } = render(<ImportPreview />);
  act(() => vi.advanceTimersByTime(1000));
  screen.getByText('No. 15');
  board.now = mine;
  rerender(<ImportPreview />);
  screen.getByText('No. 15');
});
