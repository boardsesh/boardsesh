// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

type Closers = { onClose?: () => void; onDone?: () => void; onPressRow?: (row: string) => void };

const routerMock = vi.hoisted(() => ({ back: vi.fn(), canGoBack: vi.fn(() => true), replace: vi.fn() }));
const paramsCtrl = vi.hoisted(() => ({ params: {} as Record<string, string>, flag: true }));
const listProps = vi.hoisted(() => ({ current: null as Closers | null }));
const otherProps = vi.hoisted(() => ({ current: null as { onBack: () => void } | null }));
const backHandler = vi.hoisted(() => ({ current: null as (() => boolean) | null }));
const importsCtrl = vi.hoisted(() => ({ data: [] as { boardType: string; state: string; ticksAdded: number }[] }));

vi.mock('react-native', () => ({
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      backHandler.current = listener;
      return { remove: vi.fn() };
    },
  },
  View: () => null,
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => paramsCtrl.params }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ scopedRouter: routerMock }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: () => paramsCtrl.flag,
  useFeatureFlagsResolved: () => true,
  useMoonBoardLogbookImportEnabled: () => true,
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({
  useLogbookImports: () => ({ data: importsCtrl.data }),
}));
vi.mock('../KilterForkPage', () => ({ KilterForkPage: () => null }));
vi.mock('../logbook-import-steps', () => ({
  FileStep: () => null,
  OnTheirWayStep: () => null,
  SignInStep: () => null,
}));
vi.mock('../LogbookImportListPage', () => ({
  LogbookImportListPage: (props: Closers) => {
    listProps.current = props;
    return null;
  },
  OtherBoardsPage: (props: { onBack: () => void }) => {
    otherProps.current = props;
    return null;
  },
}));

import { LogbookImportScreen } from '../LogbookImportScreen';

beforeEach(() => {
  vi.clearAllMocks();
  routerMock.canGoBack.mockReturnValue(true);
  listProps.current = null;
  otherProps.current = null;
  backHandler.current = null;
  importsCtrl.data = [];
  paramsCtrl.flag = true;
});

describe('LogbookImportScreen from the logbook step before the first pick', () => {
  it('closing a first run goes on to the first-board picker', () => {
    paramsCtrl.params = { onboarding: 'first-run' };
    render(<LogbookImportScreen />);
    act(() => listProps.current?.onClose?.());
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/boards',
      params: { source: 'onboarding', firstBoard: '1' },
    });
    expect(routerMock.back).not.toHaveBeenCalled();
  });

  it('closing a replay goes on to the board step with the chosen brand', () => {
    paramsCtrl.params = { onboarding: 'replay', board: 'other' };
    render(<LogbookImportScreen />);
    // `other` opens on the smaller Aurora brands; Back lands on the list.
    act(() => otherProps.current?.onBack());
    act(() => listProps.current?.onClose?.());
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/onboarding',
      params: { step: 'board', brand: 'other' },
    });
  });

  it('Android Back on the first step goes on to the pick too', () => {
    paramsCtrl.params = { onboarding: 'first-run' };
    render(<LogbookImportScreen />);
    let handled: boolean | undefined;
    act(() => {
      handled = backHandler.current?.();
    });
    expect(handled).toBe(true);
    expect(routerMock.replace).toHaveBeenCalledTimes(1);
  });

  it('a brand whose logbook is already in goes on to the pick, not its replay', () => {
    importsCtrl.data = [{ boardType: 'tension', state: 'DONE', ticksAdded: 12 }];
    paramsCtrl.params = { onboarding: 'replay' };
    render(<LogbookImportScreen />);
    act(() => listProps.current?.onPressRow?.('tension'));
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/onboarding',
      params: { step: 'board', brand: 'tension' },
    });
  });

  it('ranks the brand opened last, not the one it arrived with', () => {
    paramsCtrl.params = { onboarding: 'replay', board: 'kilter' };
    render(<LogbookImportScreen />);
    act(() => backHandler.current?.());
    act(() => listProps.current?.onPressRow?.('moonboard'));
    act(() => backHandler.current?.());
    act(() => listProps.current?.onClose?.());
    expect(routerMock.replace).toHaveBeenLastCalledWith({
      pathname: '/onboarding',
      params: { step: 'board', brand: 'moonboard' },
    });
  });

  it('with the flag off, a visit from onboarding goes on to the pick, not Connected apps', () => {
    paramsCtrl.flag = false;
    paramsCtrl.params = { onboarding: 'first-run' };
    render(<LogbookImportScreen />);
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/boards',
      params: { source: 'onboarding', firstBoard: '1' },
    });
  });

  it('an ordinary visit closes back where it came from', () => {
    paramsCtrl.params = {};
    render(<LogbookImportScreen />);
    act(() => listProps.current?.onClose?.());
    expect(routerMock.back).toHaveBeenCalledTimes(1);
    expect(routerMock.replace).not.toHaveBeenCalled();
    expect(backHandler.current?.()).toBe(false);
  });
});
