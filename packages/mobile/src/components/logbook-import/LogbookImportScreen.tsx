import { useCallback, useEffect, useReducer, useRef } from 'react';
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
  isLogbookImportBrand,
  logbookImportFlowReducer,
  orderListRows,
  rowKeyForBrand,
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
import { boardPickHref, parseLogbookBeforePickMode, rowForBoardParam } from '../../lib/onboarding/logbook-before-pick';
import { useLogbookImportOpenedTracking } from '../../lib/logbook-import/use-logbook-import-analytics';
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
 *
 * `?onboarding=first-run|replay` marks a visit from the logbook step before the
 * first board pick: closing it (the list's close, Done, Android Back on the
 * first step) goes on to that pick, with the chosen brand, instead of back.
 */
export function LogbookImportScreen() {
  const { systemColors } = useTheme();
  const params = useLocalSearchParams<{ board?: string; entry?: string; onboarding?: string }>();
  const onboarding = parseLogbookBeforePickMode(params.onboarding);
  // The brand last opened, for the board pick after an onboarding visit.
  const chosenRow = useRef<ListRowKey | null>(rowForBoardParam(params.board));
  // Back where it came from, or on from onboarding to the board pick.
  const close = useCallback(() => {
    if (onboarding === null) {
      closeScreen();
    } else {
      router.replace(boardPickHref(onboarding, chosenRow.current));
    }
  }, [onboarding]);
  const enabled = useLogbookImportOnboardingEnabled();
  const flagsResolved = useFeatureFlagsResolved();
  const moonBoardImportEnabled = useMoonBoardLogbookImportEnabled();
  const { isAuthenticated } = useAuth();
  const { data: activeBoard } = useActiveBoard();
  const importsQuery = useLogbookImports({ enabled: enabled && isAuthenticated });
  const imports = importsQuery.data;
  const [flow, dispatch] = useReducer(logbookImportFlowReducer, params.board, initialFlow);
  const step = currentStep(flow);
  // `?entry=` names the door this visit came through; a plain link reads `other`.
  useLogbookImportOpenedTracking(enabled, params.entry, params.board);

  // Off is today's app: a link to this route lands on Connected apps instead,
  // and a visit from onboarding goes on to the board pick.
  useEffect(() => {
    if (flagsResolved && !enabled) {
      if (onboarding === null) {
        router.replace('/settings/integrations');
      } else {
        close();
      }
    }
  }, [enabled, flagsResolved, onboarding, close]);

  const back = useCallback(() => dispatch({ type: 'back' }), []);
  const stepCount = flow.steps.length;
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stepCount > 1) {
        dispatch({ type: 'back' });
        return true;
      }
      if (onboarding !== null) {
        close();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [stepCount, onboarding, close]);

  const follow = useCallback(
    (tap: ImportTap) => {
      if (tap.kind === 'arrival') {
        // From onboarding that logbook is already in: on to the pick, with its brand first.
        router.replace(
          onboarding === null
            ? { pathname: '/logbook-arrival', params: { board: tap.brand, source: 'import_list' } }
            : boardPickHref(onboarding, rowKeyForBrand(tap.brand)),
        );
        return;
      }
      dispatch({ type: 'open', step: tap.step });
    },
    [onboarding],
  );
  const handlePressRow = useCallback(
    (row: ListRowKey) => {
      chosenRow.current = row;
      follow(tapForRow(row, imports));
    },
    [follow, imports],
  );
  const handlePressBrand = useCallback(
    (brand: LogbookImportBrand) => {
      chosenRow.current = rowKeyForBrand(brand);
      follow(tapForBrand(brand, statusForBrand(brand, imports)));
    },
    [follow, imports],
  );
  // From onboarding, `?board=` naming a brand whose logbook is already in goes on
  // to the pick, as its row would, once its status is known (cached or later).
  // Only while the climber is still on the step the route opened, and only once.
  // With the flag off the effect above has already left, so this one stays out.
  const openedStep = useRef(step);
  const leftForPick = useRef(false);
  useEffect(() => {
    if (!enabled || onboarding === null || !isLogbookImportBrand(params.board) || step !== openedStep.current) {
      return;
    }
    const tap = tapForBrand(params.board, statusForBrand(params.board, imports));
    if (tap.kind === 'arrival' && !leftForPick.current) {
      leftForPick.current = true;
      follow(tap);
    }
  }, [enabled, onboarding, params.board, step, imports, follow]);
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
          onClose={close}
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
      // From onboarding, Done after a file import goes on to the pick, like "On their way".
      return (
        <FileStep
          key={step.brand}
          brand={step.brand}
          onBack={back}
          onDone={onboarding === null ? handleAddAnother : close}
        />
      );
    case 'on-their-way':
      return (
        <OnTheirWayStep
          key={step.brand}
          brand={step.brand}
          pill={startedPillFor(step.brand, imports)}
          onAddAnother={handleAddAnother}
          onDone={close}
        />
      );
  }
}
