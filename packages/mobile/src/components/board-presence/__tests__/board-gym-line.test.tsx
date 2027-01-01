// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

vi.mock('../../gym-page/use-gym-page-data', () => ({
  useGymPageGym: () => ({ data: { uuid: 'gym-1', name: 'The Pump Station', isPublic: true, isListed: true } }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { gym?: string }) => `${key}:${options?.gym ?? ''}` }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16 } }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: { children?: ReactNode; onPress: () => void; accessibilityLabel: string }) =>
    createElement('button', { onClick: props.onPress, 'aria-label': props.accessibilityLabel }, props.children),
}));

const { BoardGymLine } = await import('../BoardGymLine');
const { BoardSheetGymLinkContext } = await import('../board-sheet-gym-link');

const LABEL = 'mobile.boardDetail.atGym:The Pump Station';
const gymBoard = { uuid: 'b1', gymUuid: 'gym-1', gymName: 'The Pump Station' } as unknown as UserBoard;

function renderInSheet(board: UserBoard | null, openGym = vi.fn()) {
  render(
    <BoardSheetGymLinkContext.Provider value={openGym}>
      <BoardGymLine board={board} />
    </BoardSheetGymLinkContext.Provider>,
  );
  return openGym;
}

describe('BoardGymLine', () => {
  afterEach(cleanup);

  it("opens the gym's page through the board sheet", () => {
    const openGym = renderInSheet(gymBoard);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    expect(openGym).toHaveBeenCalledWith('gym-1');
  });

  it('is plain text in the wall column, which has no way to the gym page', () => {
    const { container } = render(<BoardGymLine board={gymBoard} />);
    expect(container.textContent).toBe(LABEL);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['a home wall', { gymUuid: null, gymName: null }],
    ['a gym left out of discovery', { gymIsListed: false }],
  ])('is left out for %s', (_kind, overrides) => {
    renderInSheet({ ...gymBoard, ...overrides } as UserBoard);
    expect(document.body.textContent).toBe('');
  });
});
