import { useCallback, useEffect, useReducer } from 'react';
import { BackHandler, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTheme } from '../../providers/theme-provider';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved, useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import {
  currentStep,
  initialFlow,
  logbookImportFlowReducer,
  orderListRows,
  startedPillFor,
  statusForBrand,
  tapForBrand,
  tapForRow,
  type ImportTap,
  type ListRowKey,
  type LogbookImportBrand,
} from '../../lib/logbook-import/logbook-import-model';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { useLogbookImports } from '../../lib/logbook-import/use-logbook-imports';
import { KilterForkPage } from './KilterForkPage';
import { LogbookImportListPage, OtherBoardsPage } from './LogbookImportListPage';
import { FileStep, OnTheirWayStep, SignInStep } from './logbook-import-steps';

function closeScreen(): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace('/');
  }
}

/**
 * The `/import-logbook` route: one list of boards, each running a short path
 * (Kilter's two apps, a sign-in, a file) and coming back with where its copy
 * stands. `?board=` opens straight on that brand's first step.
 *
 * The steps are this one screen's state, not routes: a route pushed from inside
 * a root modal would be a sheet on the sheet (docs/mobile/mobile-sheets-vs-routes.md).
 * The arrival replay for a brand that is in replaces this route.
 */
export function LogbookImportScreen() {
  const { systemColors } = useTheme();
  const params = useLocalSearchParams<{ board?: string }>();
  const enabled = useLogbookImportOnboardingEnabled();
  const flagsResolved = useFeatureFlagsResolved();
  const moonBoardImportEnabled = useMoonBoardLogbookImportEnabled();
  const { isAuthenticated } = useAuth();
  const { data: activeBoard } = useActiveBoard();
  const importsQuery = useLogbookImports({ enabled: enabled && isAuthenticated });
  const imports = importsQuery.data;
  const [flow, dispatch] = useReducer(logbookImportFlowReducer, params.board, initialFlow);
  const step = currentStep(flow);

  // Off is today's app: a link to this route lands on Connected apps instead.
  useEffect(() => {
    if (flagsResolved && !enabled) {
      router.replace('/settings/integrations');
    }
  }, [enabled, flagsResolved]);

  const back = useCallback(() => dispatch({ type: 'back' }), []);
  const stepCount = flow.steps.length;
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stepCount > 1) {
        dispatch({ type: 'back' });
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [stepCount]);

  const follow = useCallback((tap: ImportTap) => {
    if (tap.kind === 'arrival') {
      router.replace({ pathname: '/logbook-arrival', params: { board: tap.brand } });
      return;
    }
    dispatch({ type: 'open', step: tap.step });
  }, []);
  const handlePressRow = useCallback((row: ListRowKey) => follow(tapForRow(row, imports)), [follow, imports]);
  const handlePressBrand = useCallback(
    (brand: LogbookImportBrand) => follow(tapForBrand(brand, statusForBrand(brand, imports))),
    [follow, imports],
  );
  const handleStarted = useCallback((brand: LogbookImportBrand) => dispatch({ type: 'started', brand }), []);
  const handleAddAnother = useCallback(() => dispatch({ type: 'add-another' }), []);

  if (!enabled) {
    return <View style={{ flex: 1, backgroundColor: systemColors.groupedBackground }} />;
  }

  switch (step.kind) {
    case 'list':
      return (
        <LogbookImportListPage
          rows={orderListRows(params.board ?? activeBoard?.boardType)}
          imports={imports}
          onPressRow={handlePressRow}
          onClose={closeScreen}
        />
      );
    case 'other-boards':
      return <OtherBoardsPage imports={imports} onPressBrand={handlePressBrand} onBack={back} />;
    case 'kilter-fork':
      return (
        <KilterForkPage
          onEmail={() => dispatch({ type: 'open', step: { kind: 'sign-in', brand: 'kilter' } })}
          onUsername={() => dispatch({ type: 'open', step: { kind: 'file', brand: 'kilter' } })}
          onBack={back}
        />
      );
    case 'sign-in': {
      const { brand } = step;
      return (
        <SignInStep
          key={brand}
          brand={brand}
          moonBoardImportEnabled={moonBoardImportEnabled}
          onStarted={handleStarted}
          onCancel={back}
          onUseFile={() => {
            if (brand !== 'moonboard') {
              dispatch({ type: 'open', step: { kind: 'file', brand } });
            }
          }}
        />
      );
    }
    case 'file':
      return <FileStep key={step.brand} brand={step.brand} onBack={back} onDone={handleAddAnother} />;
    case 'on-their-way':
      return (
        <OnTheirWayStep
          key={step.brand}
          brand={step.brand}
          pill={startedPillFor(step.brand, imports)}
          onAddAnother={handleAddAnother}
          onDone={closeScreen}
        />
      );
  }
}
