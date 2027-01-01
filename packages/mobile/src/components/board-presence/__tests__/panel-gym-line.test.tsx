// @vitest-environment jsdom
// The gym under the board's name, in both places the wall panel is drawn.
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const panelProps = vi.hoisted(() => ({ seen: null as Record<string, unknown> | null }));
const activeBoard = vi.hoisted(() => ({
  uuid: 'b1',
  name: 'The Pump Station - TB2',
  boardType: 'tension',
  angle: 40,
  gymUuid: 'gym-1',
  gymName: 'The Pump Station',
}));

vi.mock('../../gym-page/use-gym-page-data', () => ({
  useGymPageGym: () => ({ data: { uuid: 'gym-1', name: 'The Pump Station', isPublic: true, isListed: true } }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { gym?: string }) => `${key}:${options?.gym ?? ''}` }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 }, borderRadius: {} }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: { children?: ReactNode; accessibilityLabel: string }) =>
    createElement('button', { 'aria-label': props.accessibilityLabel }, props.children),
}));
vi.mock('../SwitchBoardFooter', () => ({ SwitchBoardFooter: () => null }));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ boardPanelProps: { boardLabel: 'TB2' } }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: activeBoard }) }));
vi.mock('../NowOnTheWallPanel', () => ({
  NowOnTheWallPanel: (props: Record<string, unknown>) => {
    panelProps.seen = props;
    return null;
  },
}));

const { NowOnTheWallPanelView } = await import('../NowOnTheWallPanelView');
const { BoardSheetGymLinkContext } = await import('../board-sheet-gym-link');
const { IpadWallColumn } = await import('../IpadWallColumn');

const GYM_LABEL = 'mobile.boardDetail.atGym:The Pump Station';

function panelView(
  canSwitchGymWall: boolean,
  variant: 'sheet' | 'column' = 'sheet',
  overrides: Partial<UserBoard> = {},
) {
  return (
    <NowOnTheWallPanelView
      variant={variant}
      boardLabel="The Pump Station - TB2 • 40°"
      activeBoard={{ ...activeBoard, ...overrides } as UserBoard}
      canSwitchGymWall={canSwitchGymWall}
      headerTopPadding={0}
      footerBottomPadding={0}
      onSwitchBoard={vi.fn()}
      list={null}
    />
  );
}

describe('the gym line in the wall panel header', () => {
  afterEach(cleanup);

  it.each([
    ['one board', false],
    ['several boards', true],
  ])('links to a gym with %s, right under the board name', (_kind, canSwitchGymWall) => {
    const { container } = render(
      <BoardSheetGymLinkContext.Provider value={vi.fn()}>
        {panelView(canSwitchGymWall)}
      </BoardSheetGymLinkContext.Provider>,
    );
    expect(screen.getAllByRole('button', { name: GYM_LABEL })).toHaveLength(1);
    expect(container.textContent).toBe(`TB2 • 40°${GYM_LABEL}`);
  });

  it.each([
    ['a home wall', { gymUuid: null, gymName: null }],
    ['a gym left out of discovery', { gymIsListed: false }],
  ] as const)('keeps the original title and omits the gym for %s', (_kind, overrides) => {
    const { container } = render(panelView(false, 'sheet', overrides));
    expect(container.textContent).toBe('The Pump Station - TB2 • 40°');
  });

  it('keeps the angle when the board is named after the gym', () => {
    const { container } = render(panelView(false, 'sheet', { name: 'The Pump Station', sizeName: '12×12' }));
    expect(container.textContent).toBe(`Tension • 12×12 • 40°${GYM_LABEL}`);
  });

  it('uses the translated spray wall label when the gym already names the wall', () => {
    const { container } = render(panelView(false, 'sheet', { name: 'The Pump Station', boardType: 'spray' }));
    expect(container.textContent).toBe(`mobile.boardDetail.spray.kind: • 40°${GYM_LABEL}`);
  });

  it('names the gym in the wall column without a link', () => {
    const { container } = render(panelView(false, 'column'));
    expect(container.textContent).toContain(GYM_LABEL);
    expect(screen.queryByRole('button', { name: GYM_LABEL })).toBeNull();
  });

  it('gives the wall column the board to name the gym from', () => {
    render(<IpadWallColumn />);
    expect(panelProps.seen).toMatchObject({ variant: 'column', boardLabel: 'TB2', activeBoard });
  });
});
