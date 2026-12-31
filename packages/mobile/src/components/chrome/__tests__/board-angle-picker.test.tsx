// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';

const ctrl = vi.hoisted(() => ({
  widthClass: 'regular' as 'compact' | 'regular',
  board: {
    uuid: 'wall-1',
    boardType: 'moonboard',
    layoutId: 6,
    sizeId: 1,
    setIds: '24,25,26,27',
    angle: 25,
    isAngleAdjustable: true,
    gymId: null as number | null,
    slug: 'moon-wall',
  },
  setBoardAngle: vi.fn().mockResolvedValue(undefined),
  setSessionBoardPath: vi.fn().mockResolvedValue(undefined),
  reportHandledError: vi.fn(),
  currentBoard: true,
  path: 'moonboard/6/1/24,25,26,27/25',
  sessionId: 'session-a' as string | null,
  revision: 1,
  accountId: 'climber-a',
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-device-layout', () => ({
  useDeviceLayout: () => ({ isPad: true, widthClass: ctrl.widthClass }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: ctrl.board, isBoardSelectionCurrent: () => ctrl.currentBoard }),
}));
vi.mock('../../../providers/queue/queue-contexts', () => ({ useSessionBoardPath: () => ctrl.path }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueActions: () => ({ setSessionBoardPath: ctrl.setSessionBoardPath }),
  useQueueSessionId: () => ({
    sessionId: ctrl.sessionId,
    accountId: ctrl.accountId,
    sessionContextRevision: ctrl.revision,
    getSessionContextRevision: () => ctrl.revision,
  }),
}));
vi.mock('../../../lib/boards/use-set-board-angle', () => ({ useSetBoardAngle: () => ctrl.setBoardAngle }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: ctrl.reportHandledError }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../hooks/use-board-angle-options', () => ({ useBoardAngleOptions: () => [25, 40] }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 } }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../play-drawer/AngleBoardDiagram', () => ({ AngleBoardDiagram: () => null }));
vi.mock('../../play-drawer/AngleSlider', () => ({ AngleSlider: () => null }));
vi.mock('../../play-drawer/AngleSelectorSheet', () => ({
  AngleSelectorSheet: ({ visible, onAngleChange }: { visible: boolean; onAngleChange: (angle: number) => void }) =>
    visible ? (
      <div data-angle-sheet="true">
        <button type="button" onClick={() => onAngleChange(40)}>
          Choose 40°
        </button>
        <button type="button" onClick={() => onAngleChange(25)}>
          Choose 25°
        </button>
      </div>
    ) : null,
}));
vi.mock('../../navigation/AnchoredPopover', () => ({
  AnchoredPopover: ({ visible, trigger }: { visible: boolean; trigger: ReactElement }) =>
    createElement('div', null, trigger, visible ? createElement('div', { 'data-angle-popover': 'true' }) : null),
}));

import { BoardAnglePicker } from '../BoardAnglePicker';

function Picker({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  return (
    <BoardAnglePicker onOpenChange={onOpenChange}>
      {(open) => (
        <button type="button" onClick={open}>
          {ctrl.board.angle}°
        </button>
      )}
    </BoardAnglePicker>
  );
}

const shown = (container: HTMLElement) => ({
  popover: container.querySelector('[data-angle-popover]') != null,
  sheet: container.querySelector('[data-angle-sheet]') != null,
});

describe('BoardAnglePicker', () => {
  beforeEach(() => {
    ctrl.widthClass = 'regular';
    ctrl.path = 'moonboard/6/1/24,25,26,27/25';
    ctrl.board.gymId = null;
    ctrl.sessionId = 'session-a';
    ctrl.accountId = 'climber-a';
    ctrl.revision = 1;
    ctrl.currentBoard = true;
    vi.clearAllMocks();
  });

  function openPicker() {
    ctrl.widthClass = 'compact';
    const picker = render(<Picker onOpenChange={vi.fn()} />);
    fireEvent.click(picker.getByRole('button', { name: '25°' }));
    return picker;
  }

  it.each([
    [null, 'moonboard/6/1/24,25,26,27/25', 'moonboard/6/1/24,25,26,27/40'],
    [null, '/es/moonboard/6/1/27,25,24,26/25/list', 'moonboard/6/1/24,25,26,27/40'],
    [42, '/b/moon-wall/25', '/b/moon-wall/40'],
    [null, '/b/moon-wall/25', '/b/moon-wall/40'],
    [42, '/moonboard/6/1/24,25,26,27/25/list', 'moonboard/6/1/24,25,26,27/40'],
  ] as const)('publishes the new angle for reconnects on %s %s', (gymId, path, expectedPath) => {
    ctrl.path = path;
    ctrl.board.gymId = gymId;
    const picker = openPicker();
    fireEvent.click(picker.getByText('Choose 40°'));
    expect(ctrl.setBoardAngle).toHaveBeenCalledExactlyOnceWith(ctrl.board, 40);
    expect(ctrl.setSessionBoardPath).toHaveBeenCalledExactlyOnceWith(expectedPath, { angleOnly: true });
  });

  it.each(['/b/friends-wall/25', 'kilter/1/10/1,2/25', ''])(
    'keeps the change local for another or unknown wall (%s)',
    (path) => {
      ctrl.path = path;
      const picker = openPicker();
      fireEvent.click(picker.getByText('Choose 40°'));
      expect(ctrl.setBoardAngle).toHaveBeenCalledExactlyOnceWith(ctrl.board, 40);
      expect(ctrl.setSessionBoardPath).not.toHaveBeenCalled();
    },
  );

  it('keeps the local change when the session cannot rejoin', async () => {
    const failure = new Error('Cannot rejoin');
    ctrl.setSessionBoardPath.mockRejectedValueOnce(failure);
    const picker = openPicker();
    fireEvent.click(picker.getByText('Choose 40°'));
    await act(async () => {});
    expect(ctrl.setBoardAngle).toHaveBeenCalledExactlyOnceWith(ctrl.board, 40);
    expect(ctrl.reportHandledError).toHaveBeenCalledWith(failure, expect.anything());
  });

  it('keeps a change local when no session is running', () => {
    ctrl.sessionId = null;
    const picker = openPicker();
    fireEvent.click(picker.getByText('Choose 40°'));
    expect(ctrl.setBoardAngle).toHaveBeenCalledExactlyOnceWith(ctrl.board, 40);
    expect(ctrl.setSessionBoardPath).not.toHaveBeenCalled();
  });

  it('ignores an unchanged angle', () => {
    const picker = openPicker();
    fireEvent.click(picker.getByText('Choose 25°'));
    expect(ctrl.setBoardAngle).not.toHaveBeenCalled();
    expect(ctrl.setSessionBoardPath).not.toHaveBeenCalled();
  });

  it.each(['board', 'session'])('rejects a choice during a pending %s switch', (target) => {
    const picker = openPicker();
    if (target === 'board') {
      ctrl.currentBoard = false;
    } else {
      ctrl.revision += 1;
    }
    fireEvent.click(picker.getByText('Choose 40°'));
    expect(ctrl.setBoardAngle).not.toHaveBeenCalled();
    expect(ctrl.setSessionBoardPath).not.toHaveBeenCalled();
  });

  it.each(['accountId', 'sessionId'] as const)('drops the open picker when %s changes', (field) => {
    const picker = openPicker();
    ctrl[field] = 'changed';
    picker.rerender(<Picker onOpenChange={vi.fn()} />);
    expect(shown(picker.container).sheet).toBe(false);
  });

  it('closes an open popover when the width turns compact, and reports it closed', () => {
    const onOpenChange = vi.fn();
    const { container, getByRole, rerender } = render(<Picker onOpenChange={onOpenChange} />);
    fireEvent.click(getByRole('button'));
    expect(shown(container)).toEqual({ popover: true, sheet: false });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    ctrl.widthClass = 'compact';
    act(() => rerender(<Picker onOpenChange={onOpenChange} />));
    // Closed, not swapped for a sheet the climber never asked for.
    expect(shown(container)).toEqual({ popover: false, sheet: false });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('closes an open sheet when the width turns regular', () => {
    ctrl.widthClass = 'compact';
    const onOpenChange = vi.fn();
    const { container, getByRole, rerender } = render(<Picker onOpenChange={onOpenChange} />);
    fireEvent.click(getByRole('button'));
    expect(shown(container)).toEqual({ popover: false, sheet: true });

    ctrl.widthClass = 'regular';
    act(() => rerender(<Picker onOpenChange={onOpenChange} />));
    expect(shown(container)).toEqual({ popover: false, sheet: false });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('reports closed when it unmounts while open', () => {
    const onOpenChange = vi.fn();
    const { getByRole, unmount } = render(<Picker onOpenChange={onOpenChange} />);
    fireEvent.click(getByRole('button'));
    unmount();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
