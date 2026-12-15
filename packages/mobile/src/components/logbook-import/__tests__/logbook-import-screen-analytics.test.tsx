// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  params: {} as { board?: string; entry?: string },
  enabled: true,
  flagsResolved: true,
  imports: [] as Record<string, unknown>[],
  track: vi.fn(),
  router: { replace: vi.fn(), back: vi.fn(), canGoBack: () => true },
  onPressRow: null as ((row: string) => void) | null,
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => mocks.params }));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { groupedBackground: '#000' } }),
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlagsResolved: () => mocks.flagsResolved,
  useMoonBoardLogbookImportEnabled: () => true,
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: undefined }) }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ scopedRouter: mocks.router }));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => mocks.enabled,
}));
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({
  useLogbookImports: () => ({ data: mocks.imports }),
}));
vi.mock('../KilterForkPage', () => ({ KilterForkPage: () => null }));
vi.mock('../logbook-import-steps', () => ({
  FileStep: () => null,
  OnTheirWayStep: () => null,
  SignInStep: () => null,
}));
vi.mock('../LogbookImportListPage', () => ({
  OtherBoardsPage: () => null,
  LogbookImportListPage: ({ onPressRow }: { onPressRow: (row: string) => void }) => {
    mocks.onPressRow = onPressRow;
    return null;
  },
}));

import { LogbookImportScreen } from '../LogbookImportScreen';

const opened = () => mocks.track.mock.calls.filter(([name]) => name === 'Logbook Import Opened');

describe('LogbookImportScreen analytics', () => {
  beforeEach(() => {
    mocks.params = {};
    mocks.enabled = true;
    mocks.flagsResolved = true;
    mocks.imports = [];
    mocks.track.mockReset();
    mocks.router.replace.mockReset();
    mocks.onPressRow = null;
  });

  it('sends one Opened with the door and board it came with', () => {
    mocks.params = { board: 'tension', entry: 'progress_card' };
    const { rerender } = render(<LogbookImportScreen />);
    rerender(<LogbookImportScreen />);
    expect(opened()).toEqual([['Logbook Import Opened', { entry: 'progress_card', boardType: 'tension' }]]);
  });

  it('reads a plain link as other', () => {
    render(<LogbookImportScreen />);
    expect(opened()).toEqual([['Logbook Import Opened', { entry: 'other', boardType: null }]]);
  });

  it('sends nothing with the flag off', () => {
    mocks.enabled = false;
    mocks.params = { entry: 'offer' };
    render(<LogbookImportScreen />);
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('opens a landed brand’s replay as from the import list', () => {
    mocks.imports = [
      {
        boardType: 'tension',
        state: 'DONE',
        ticksAdded: 12,
        startedAt: '2026-12-01T00:00:00Z',
        finishedAt: '2026-12-01T01:00:00Z',
        arrivalSeenAt: null,
      },
    ];
    render(<LogbookImportScreen />);
    act(() => mocks.onPressRow?.('tension'));
    expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/logbook-arrival',
      params: { board: 'tension', source: 'import_list' },
    });
  });
});
