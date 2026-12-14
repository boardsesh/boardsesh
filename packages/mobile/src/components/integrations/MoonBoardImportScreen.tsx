import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../providers/auth-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useToast } from '../../providers/toast-provider';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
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
import type { MoonBoardImportPlace } from './MoonBoardImportDoneSections';
import { smartPlaylistHref } from '../../lib/smart-playlists';

function closeScreen(): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace('/');
  }
}

/** Where each "What came over" row opens: You › Logbook, Liked climbs, your own playlists. */
const COPIED_PLACE_HREFS = {
  logbook: { pathname: '/(tabs)/profile', params: { tab: 'logbook' } },
  favorites: smartPlaylistHref('LIKED_CLIMBS', 'other'),
  playlists: { pathname: '/(tabs)/discover/all', params: { source: 'owned' } },
} as const satisfies Record<MoonBoardImportPlace, Href>;

/**
 * Closes this modal, then opens where the copy landed. With its anchor, so Back
 * from Liked climbs or the playlist library reaches Discover's main page even
 * when Discover was never opened this launch (the JS tab bars mount tabs lazily).
 */
function openCopiedPlace(place: MoonBoardImportPlace): void {
  if (router.canGoBack()) {
    router.dismiss();
    router.navigate(COPIED_PLACE_HREFS[place], { withAnchor: true });
  } else {
    router.replace(COPIED_PLACE_HREFS[place], { withAnchor: true });
  }
}

/**
 * The `/moonboard-import` route: the once-only invite (`?source=invite`) and the
 * MoonBoard card's entry in Connected apps open the same screen.
 *
 * The login lives in this component's state only. It goes into one request
 * and the password is cleared as soon as that request answers, right or wrong.
 * The calls are plain async functions rather than React Query mutations, so no
 * mutation cache keeps the variables.
 *
 * Those calls outlive the screen: a climber can close it mid-call, sign out and
 * sign in as someone else before the answer lands, and `authenticatedFetch`
 * hands back the old answer when the credentials it started with are gone.
 * Each tap therefore captures the auth credential generation, and an answer that
 * lands under another one is dropped: no cache write, no toast, no status
 * refetch, and no follow-up request.
 *
 * Refreshing the logbook once the copy finishes is not this screen's job: the
 * QueryClient watches the status cache for that (`moonboard-import-completion.ts`),
 * so it happens with the screen closed too.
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
  const refetchStatus = statusQuery.refetch;

  const [state, dispatch] = useReducer(moonBoardImportReducer, INITIAL_MOONBOARD_IMPORT_STATE);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const busyRef = useRef<MoonBoardImportAction | null>(null);
  busyRef.current = state.busy;

  // Lift Connect again once the wait is over (a rate limit, MoonBoard unreachable, or a wrong login's minute).
  useEffect(() => {
    if (state.retryAt === null) {
      return;
    }
    const timer = setTimeout(() => dispatch({ type: 'retry-elapsed' }), Math.max(0, state.retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state.retryAt]);

  /**
   * One call, for the account that was signed in when the climber tapped
   * (`generation`). True only when it succeeded for that account. A call that
   * starts or answers under another account does nothing and returns false.
   */
  const run = useCallback(
    async (
      action: MoonBoardImportAction,
      call: () => Promise<MoonBoardImportStatus>,
      generation: number,
    ): Promise<boolean> => {
      if (busyRef.current !== null) {
        return false;
      }
      // Checked in the same tick as the call starts, so `authenticatedFetch`
      // sends it with this generation's credentials or not at all.
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return false;
      }
      busyRef.current = action;
      dispatch({ type: 'started', action });
      try {
        const next = await call();
        if (!isAuthCredentialGenerationCurrent(generation)) {
          dispatch({ type: 'abandoned', action });
          return false;
        }
        queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, next);
        dispatch({ type: 'succeeded', action });
        return true;
      } catch (error) {
        if (!isAuthCredentialGenerationCurrent(generation)) {
          dispatch({ type: 'abandoned', action });
          return false;
        }
        const failure: MoonBoardImportFailure = moonBoardImportFailureOf(error);
        dispatch({ type: 'failed', action, failure, now: Date.now() });
        // The server knows better than this screen what is linked, and whether
        // the import is open (a closed one turns the screen to "not switched on yet").
        if (failure.kind === 'not-linked' || failure.kind === 'not-open') {
          void refetchStatus();
        }
        return false;
      } finally {
        busyRef.current = null;
      }
    },
    [queryClient, refetchStatus],
  );

  // Switched off, or signed out: say so instead of asking for a login the
  // server would refuse.
  const resolveBlockedFailure = (): MoonBoardImportFailure | null => {
    if (!enabled) {
      return {
        kind: 'not-open',
      };
    }
    if (!isAuthenticated) {
      return {
        kind: 'signed-out',
      };
    }
    return null;
  };
  const blockedFailure: MoonBoardImportFailure | null = resolveBlockedFailure();
  const loadFailure = statusQuery.isError ? moonBoardImportFailureOf(statusQuery.error) : null;
  const step = blockedFailure ? 'load-failed' : moonBoardImportStepFor(status, statusQuery.isError);

  const handleConnect = useCallback(() => {
    if (!canConnectMoonBoard(state, { username, password }, Date.now())) {
      return;
    }
    const submittedPassword = password;
    // Cleared now, whatever the answer: a wrong password is typed again.
    setPassword('');
    // The climber asked for this copy already and it stopped on the saved
    // login; entering it again is the go-ahead to try once more.
    const requestAfterLink = step === 'relink';
    // One account for the link and the request that follows it: a request
    // after a sign-in as someone else would ask for a copy they never asked for.
    const generation = captureAuthCredentialGeneration();
    void (async () => {
      const linked = await run('link', () => linkMoonBoardAccount(username, submittedPassword), generation);
      if (linked && requestAfterLink) {
        await run('request', requestMoonBoardImport, generation);
      }
    })();
  }, [password, run, state, step, username]);

  const handleRequest = useCallback(() => {
    void run('request', requestMoonBoardImport, captureAuthCredentialGeneration());
  }, [run]);

  const handleUnlink = useCallback(() => {
    // Captured before the confirm: a yes given after an account switch unlinks nothing.
    const generation = captureAuthCredentialGeneration();
    void (async () => {
      const confirmed = await confirm({
        title: t('aurora.moonboard.logbookImport.unlinkConfirm.title'),
        message: t('aurora.moonboard.logbookImport.unlinkConfirm.message'),
        confirmLabel: t('aurora.moonboard.logbookImport.unlinkConfirm.confirm'),
        cancelLabel: t('aurora.moonboard.logbookImport.unlinkConfirm.cancel'),
        destructive: true,
      });
      if (!confirmed) {
        return;
      }
      if (await run('unlink', unlinkMoonBoardAccount, generation)) {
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
    void refetchStatus();
  }, [refetchStatus]);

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
      onOpenCopied={openCopiedPlace}
      onClose={closeScreen}
    />
  );
}
