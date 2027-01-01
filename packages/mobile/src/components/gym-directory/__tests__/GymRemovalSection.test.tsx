// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Gym } from '@boardsesh/shared-schema';

type Children = { children?: ReactNode };
type ButtonProps = { title: string; onPress: () => void; testID?: string; disabled?: boolean };
type DeleteStateData = { canDelete: boolean; deleteBlocker: string | null } | null;

const state = vi.hoisted(() => ({
  deleteState: null as DeleteStateData,
  reportsEnabled: true,
  stack: 'root' as 'root' | 'boards',
  confirmResult: true,
  mutateAsync: vi.fn(),
  refetch: vi.fn(),
  showToast: vi.fn(),
  confirm: vi.fn(),
  dismissTo: vi.fn(),
  dismissAll: vi.fn(),
  openReport: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: Children) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));

vi.mock('expo-router', () => ({
  useRouter: () => ({ dismissTo: state.dismissTo, dismissAll: state.dismissAll }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US', resolvedLanguage: 'en-US' } }),
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'material',
    systemColors: { label: '#000', secondaryLabel: '#666' },
    m3: { onSurfaceVariant: '#49454F' },
  }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: state.showToast }) }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => state.confirm }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useDirectoryReportsEnabled: () => state.reportsEnabled,
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useGymDeleteState: () => ({ data: state.deleteState, refetch: state.refetch }),
  useDeleteGym: () => ({ mutateAsync: state.mutateAsync }),
}));
vi.mock('../../../lib/open-url', () => ({ openExternalUrl: vi.fn() }));
vi.mock('../../report-problem/use-report-problem', () => ({
  useReportProblemHost: () => ({ openReport: state.openReport, sheet: null }),
}));
vi.mock('../../gym-page/use-gym-route-stack', () => ({ useGymRouteStack: () => state.stack }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 } }));

vi.mock('../../Text', () => ({
  Text: ({ children }: Children) => createElement('span', null, children),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress, type: 'button' }, label),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, testID, disabled }: ButtonProps) =>
    createElement('button', { onClick: onPress, type: 'button', 'data-testid': testID, disabled }, title),
}));

import { GymRemovalSection } from '../GymRemovalSection';

const gym = { uuid: 'gym-uuid-1', name: 'Bonsist' } as unknown as Gym;

describe('GymRemovalSection', () => {
  beforeEach(() => {
    state.deleteState = null;
    state.reportsEnabled = true;
    state.stack = 'root';
    state.confirmResult = true;
    state.mutateAsync.mockReset().mockResolvedValue(true);
    state.refetch.mockReset();
    state.showToast.mockReset();
    state.confirm.mockReset().mockImplementation(async () => state.confirmResult);
    state.dismissTo.mockReset();
    state.dismissAll.mockReset();
    state.openReport.mockReset();
  });

  it('renders nothing while the delete state is unknown', () => {
    state.deleteState = null;
    const { container } = render(<GymRemovalSection gym={gym} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for a non-owner', () => {
    state.deleteState = { canDelete: false, deleteBlocker: null };
    const { container } = render(<GymRemovalSection gym={gym} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for a blocker when directory reports are off', () => {
    state.deleteState = { canDelete: false, deleteBlocker: 'OTHER_BOARDS' };
    state.reportsEnabled = false;
    const { container } = render(<GymRemovalSection gym={gym} />);
    expect(container.innerHTML).toBe('');
  });

  it('confirms, deletes by uuid and closes back to the board picker from the boards stack', async () => {
    state.deleteState = { canDelete: true, deleteBlocker: null };
    state.stack = 'boards';
    render(<GymRemovalSection gym={gym} />);

    expect(screen.getByText('gymDelete.deleteHint')).toBeTruthy();
    fireEvent.click(screen.getByText('gymDelete.delete'));

    await waitFor(() => expect(state.dismissTo).toHaveBeenCalledWith('/boards'));
    expect(state.confirm).toHaveBeenCalledTimes(1);
    expect(state.mutateAsync).toHaveBeenCalledWith('gym-uuid-1');
    expect(state.dismissAll).not.toHaveBeenCalled();
    expect(state.showToast).toHaveBeenCalledWith('gymDelete.deleted', 'success');
  });

  it('closes the whole stack from the root stack', async () => {
    state.deleteState = { canDelete: true, deleteBlocker: null };
    state.stack = 'root';
    render(<GymRemovalSection gym={gym} />);

    fireEvent.click(screen.getByText('gymDelete.delete'));

    await waitFor(() => expect(state.dismissAll).toHaveBeenCalledTimes(1));
    expect(state.dismissTo).not.toHaveBeenCalled();
  });

  it('does nothing when the confirmation is cancelled', async () => {
    state.deleteState = { canDelete: true, deleteBlocker: null };
    state.confirmResult = false;
    render(<GymRemovalSection gym={gym} />);

    fireEvent.click(screen.getByText('gymDelete.delete'));

    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1));
    expect(state.mutateAsync).not.toHaveBeenCalled();
    expect(state.dismissAll).not.toHaveBeenCalled();
    expect(state.dismissTo).not.toHaveBeenCalled();
  });

  it('shows an error toast and refetches the delete state when the delete fails', async () => {
    state.deleteState = { canDelete: true, deleteBlocker: null };
    state.mutateAsync.mockRejectedValue(new Error('refused'));
    render(<GymRemovalSection gym={gym} />);

    fireEvent.click(screen.getByText('gymDelete.delete'));

    await waitFor(() => expect(state.showToast).toHaveBeenCalledWith('gymDelete.error', 'error'));
    expect(state.refetch).toHaveBeenCalledTimes(1);
    expect(state.dismissAll).not.toHaveBeenCalled();
    expect(state.dismissTo).not.toHaveBeenCalled();
  });

  it('shows the other-boards reason and opens Report a problem for the gym', () => {
    state.deleteState = { canDelete: false, deleteBlocker: 'OTHER_BOARDS' };
    render(<GymRemovalSection gym={gym} />);

    expect(screen.getByText('gymDelete.blockedOtherBoards')).toBeTruthy();
    expect(screen.queryByText('gymDelete.delete')).toBeNull();
    fireEvent.click(screen.getByText('gymDelete.ask'));

    expect(state.openReport).toHaveBeenCalledWith({ kind: 'gym', gym });
  });

  it('shows the claimed reason when the gym is held through a claim', () => {
    state.deleteState = { canDelete: false, deleteBlocker: 'CLAIMED' };
    render(<GymRemovalSection gym={gym} />);

    expect(screen.getByText('gymDelete.blockedClaimed')).toBeTruthy();
    expect(screen.getByText('gymDelete.ask')).toBeTruthy();
  });
});
