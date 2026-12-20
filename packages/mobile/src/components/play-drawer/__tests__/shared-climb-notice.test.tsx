// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { SharedClimbNotice } from '../SharedClimbNotice';

const request = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
vi.mock('@boardsesh/graphql/operations', () => ({ GET_CLIMB: 'GetClimb' }));
vi.mock('../../../lib/graphql/offline-request', () => ({ offlineAwareRequest: request }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: open }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: toast }) }));
vi.mock('../../../lib/boards/shared-climb', () => ({ fitsSharedClimb: () => true }));
vi.mock('../../../lib/climb-to-queue-item', () => ({
  climbToQueueItem: (climb: Climb) => ({ uuid: 'preview', climb }),
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 4: 16 } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => children }));
vi.mock('../SharedClimbSuggestions', () => ({
  SharedClimbSuggestions: ({ climb, onSelect }: { climb: Climb; onSelect: (candidate: Climb) => void }) =>
    createElement(
      'button',
      { onClick: () => onSelect({ ...climb, uuid: 'short', angle: 40 }) },
      'Preview short version',
    ),
}));

function preview(boardName: string) {
  const activeBoard = { boardName, layoutId: 8, sizeId: 17, setIds: '26,27', angle: 40 };
  const climb = { uuid: 'tall', boardType: boardName, layoutId: 8, angle: 35 } as Climb;
  const view = render(createElement(SharedClimbNotice, { activeBoard, climb }));
  fireEvent.click(view.getByRole('button'));
  return { view, activeBoard };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('selecting a shared climb alternative', () => {
  it('opens the alternative as a private preview at the active angle with its own tick identity', () => {
    const { activeBoard } = preview('kilter');
    expect(request).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'short', angle: 40 }), {
      boardConfig: activeBoard,
      sharedClimb: true,
      previewQueueItem: expect.objectContaining({ climb: expect.objectContaining({ uuid: 'short', angle: 40 }) }),
    });
  });
  it('reads the Quantum controller route on the selected wall', async () => {
    const climb = { uuid: 'short', controllerRouteUuid: 'route' };
    request.mockResolvedValueOnce({ climb });
    const { activeBoard } = preview('quantum');
    await waitFor(() => expect(open).toHaveBeenCalledWith(climb, expect.objectContaining({ sharedClimb: true })));
    expect(request).toHaveBeenCalledWith('GetClimb', { ...activeBoard, climbUuid: 'short' });
  });
  it('does not offer activation when the controller route is missing', async () => {
    request.mockResolvedValueOnce({ climb: { uuid: 'short' } });
    preview('quantum');
    await waitFor(() => expect(toast).toHaveBeenCalledOnce());
    expect(open).not.toHaveBeenCalled();
  });
  it('discards a late response after dismissal', async () => {
    request.mockResolvedValueOnce({ climb: { uuid: 'short', controllerRouteUuid: 'route' } });
    preview('quantum').view.unmount();
    await Promise.resolve();
    await Promise.resolve();
    expect(open).not.toHaveBeenCalled();
  });
});
