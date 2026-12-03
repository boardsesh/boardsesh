import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../providers/auth-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useToast } from '../../providers/toast-provider';
import { invalidateOwnDataAfterImport } from '../../lib/integrations/board-import-completion';
import {
  linkMoonBoardAccount,
  moonBoardImportFailureOf,
  requestMoonBoardImport,
  unlinkMoonBoardAccount,
  type MoonBoardImportFailure,
  type MoonBoardImportStatus,
} from '../../lib/moonboard-import/moonboard-import-api';
import {
  canConnectMoonBoard,
  INITIAL_MOONBOARD_IMPORT_STATE,
  moonBoardImportLastTryStopped,
  moonBoardImportProgressFor,
  moonBoardImportReducer,
  moonBoardImportStepFor,
  type MoonBoardImportAction,
} from '../../lib/moonboard-import/moonboard-import-flow';
import {
  MOONBOARD_IMPORT_STATUS_QUERY_KEY,
  useMoonBoardImportStatus,
} from '../../lib/moonboard-import/use-moonboard-import-status';
import { MoonBoardImportView, type MoonBoardImportSource } from './MoonBoardImportView';

function closeScreen(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * The `/moonboard-import` route: the once-only invite (`?source=invite`) and the
 * MoonBoard card's entry in Connected apps open the same screen.
 *
 * The login lives in this component's state only. It goes into one request
 * and the password is cleared as soon as that request answers, right or wrong.
 * The calls are plain async functions rather than React Query mutations, so no
 * mutation cache keeps the variables.
 */
export function MoonBoardImportScreen() {
  const { t } = useTranslation('settings');
  const params = useLocalSearchParams<{ source?: string }>();
  const source: MoonBoardImportSource = params.source === 'invite' ? 'invite' : 'settings';
  const { isAuthenticated } = useAuth();
  const enabled = useMoonBoardLogbookImportEnabled();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const statusQuery = useMoonBoardImportStatus({ enabled: enabled && isAuthenticated });
  const status = statusQuery.data;

  const [state, dispatch] = useReducer(moonBoardImportReducer, INITIAL_MOONBOARD_IMPORT_STATE);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const busyRef = useRef<MoonBoardImportAction | null>(null);
  busyRef.current = state.busy;

  // Lift Connect again once the wait is over (a rate limit, MoonBoard unreachable, or a wrong login's minute).
  useEffect(() => {
    if (state.retryAt === null) return;
    const timer = setTimeout(() => dispatch({ type: 'retry-elapsed' }), Math.max(0, state.retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state.retryAt]);

  // The copy finishing while the climber watches: refresh what it fed.
  const previousImportState = useRef(status?.import?.status);
  useEffect(() => {
    const next = status?.import?.status;
    if (
      next === 'complete' &&
      previousImportState.current !== undefined &&
      previousImportState.current !== 'complete'
    ) {
      invalidateOwnDataAfterImport(queryClient);
    }
    previousImportState.current = next;
  }, [queryClient, status?.import?.status]);

  const run = useCallback(
    async (action: MoonBoardImportAction, call: () => Promise<MoonBoardImportStatus>): Promise<boolean> => {
      if (busyRef.current !== null) return false;
      busyRef.current = action;
      dispatch({ type: 'started', action });
      try {
        const next = await call();
        queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, next);
        dispatch({ type: 'succeeded', action });
        return true;
      } catch (error) {
        const failure: MoonBoardImportFailure = moonBoardImportFailureOf(error);
        dispatch({ type: 'failed', action, failure, now: Date.now() });
        // The server knows better than this screen what is linked, and whether
        // the import is open (a closed one turns the screen to "not switched on yet").
        if (failure.kind === 'not-linked' || failure.kind === 'not-open') void statusQuery.refetch();
        return false;
      } finally {
        busyRef.current = null;
      }
    },
    [queryClient, statusQuery],
  );

  // Switched off, or signed out: say so instead of asking for a login the
  // server would refuse.
  const blockedFailure: MoonBoardImportFailure | null = !enabled
    ? { kind: 'not-open' }
    : !isAuthenticated
      ? { kind: 'signed-out' }
      : null;
  const loadFailure = statusQuery.isError ? moonBoardImportFailureOf(statusQuery.error) : null;
  const step = blockedFailure ? 'load-failed' : moonBoardImportStepFor(status, statusQuery.isError);

  const handleConnect = useCallback(() => {
    if (!canConnectMoonBoard(state, { username, password }, Date.now())) return;
    const submittedPassword = password;
    // Cleared now, whatever the answer: a wrong password is typed again.
    setPassword('');
    // The climber asked for this copy already and it stopped on the saved
    // login; entering it again is the go-ahead to try once more.
    const requestAfterLink = step === 'relink';
    void (async () => {
      const linked = await run('link', () => linkMoonBoardAccount(username, submittedPassword));
      if (linked && requestAfterLink) await run('request', requestMoonBoardImport);
    })();
  }, [password, run, state, step, username]);

  const handleRequest = useCallback(() => {
    void run('request', requestMoonBoardImport);
  }, [run]);

  const handleUnlink = useCallback(() => {
    void (async () => {
      const confirmed = await confirm({
        title: t('aurora.moonboard.logbookImport.unlinkConfirm.title'),
        message: t('aurora.moonboard.logbookImport.unlinkConfirm.message'),
        confirmLabel: t('aurora.moonboard.logbookImport.unlinkConfirm.confirm'),
        cancelLabel: t('aurora.moonboard.logbookImport.unlinkConfirm.cancel'),
        destructive: true,
      });
      if (!confirmed) return;
      if (await run('unlink', unlinkMoonBoardAccount)) {
        showToast(t('aurora.moonboard.logbookImport.unlinked'), 'success');
      }
    })();
  }, [confirm, run, showToast, t]);

  const handleChangeUsername = useCallback((value: string) => {
    setUsername(value);
    dispatch({ type: 'edited' });
  }, []);
  const handleChangePassword = useCallback((value: string) => {
    setPassword(value);
    dispatch({ type: 'edited' });
  }, []);

  const handleRetryLoad = useCallback(() => {
    void statusQuery.refetch();
  }, [statusQuery]);

  return (
    <MoonBoardImportView
      source={source}
      step={step}
      progress={moonBoardImportProgressFor(status)}
      lastTryStopped={moonBoardImportLastTryStopped(status)}
      linked={status?.linked === true}
      username={username}
      password={password}
      onChangeUsername={handleChangeUsername}
      onChangePassword={handleChangePassword}
      busy={state.busy}
      canConnect={canConnectMoonBoard(state, { username, password }, Date.now())}
      failure={blockedFailure ?? (step === 'load-failed' ? loadFailure : (state.failure?.failure ?? null))}
      onConnect={handleConnect}
      onRequest={handleRequest}
      onUnlink={handleUnlink}
      onRetryLoad={handleRetryLoad}
      onClose={closeScreen}
    />
  );
}
