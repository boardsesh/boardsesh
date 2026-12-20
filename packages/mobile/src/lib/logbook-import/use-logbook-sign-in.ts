import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { failureReasonFor, saveBoardCredential } from '../integrations/save-board-credential';
import { AURORA_CREDENTIALS_QUERY_KEY, AURORA_UNSYNCED_QUERY_KEY } from '../integrations/board-account-query-keys';
import { trackLinkFailed, trackLinkStarted, trackLinkSucceeded } from '../integrations/board-link-analytics';
import { linkMoonBoardAccount, requestMoonBoardImport } from '../moonboard-import/moonboard-import-api';
import { MOONBOARD_IMPORT_STATUS_QUERY_KEY } from '../moonboard-import/moonboard-import-query-keys';
import { trackLogbookImportRequested } from './logbook-import-analytics';
import { signInErrorFor, type SignInError } from './logbook-import-errors';
import { isLogbookImportOnboardingLive } from './logbook-import-flag';
import type { LogbookImportBrand } from './logbook-import-model';
import { LOGBOOK_IMPORTS_QUERY_KEY } from './use-logbook-imports';

const LINK_SOURCE = 'import_logbook' as const;

/** The account the climber tapped under is still the signed-in one. */
class AccountChanged extends Error {}

/**
 * Signs in to one board and starts the copy, with the error kept for the page
 * to show inline.
 *
 * Aurora boards and Kilter reuse Connected apps' endpoints: a link queues the
 * first copy on the server. MoonBoard links and then asks for the copy in the
 * same tap; the climber's tap on "Copy" is that request.
 *
 * Every call belongs to the account signed in when the climber tapped. An answer
 * that lands under another account changes nothing: no cache write, no error.
 * The password goes into one request body and is never kept here.
 */
export function useLogbookSignIn({ moonBoardImportEnabled }: { moonBoardImportEnabled: boolean }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  const busyRef = useRef(false);

  const signInToAurora = useCallback(
    async (brand: Exclude<LogbookImportBrand, 'moonboard'>, username: string, password: string, generation: number) => {
      trackLinkStarted({ boardType: brand, source: LINK_SOURCE });
      try {
        await saveBoardCredential({ boardType: brand, username, password });
      } catch (failure) {
        if (isAuthCredentialGenerationCurrent(generation)) {
          trackLinkFailed({ boardType: brand, source: LINK_SOURCE }, failureReasonFor(failure));
        }
        throw failure;
      }
      if (!isAuthCredentialGenerationCurrent(generation)) {
        throw new AccountChanged();
      }
      trackLinkSucceeded({ boardType: brand, source: LINK_SOURCE });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: AURORA_CREDENTIALS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: AURORA_UNSYNCED_QUERY_KEY }),
      ]);
    },
    [queryClient],
  );

  const signInToMoonBoard = useCallback(
    async (username: string, password: string, generation: number) => {
      const linked = await linkMoonBoardAccount(username, password);
      if (!isAuthCredentialGenerationCurrent(generation)) {
        throw new AccountChanged();
      }
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, linked);
      const requested = await requestMoonBoardImport();
      if (!isAuthCredentialGenerationCurrent(generation)) {
        throw new AccountChanged();
      }
      // The root poller and completion watcher follow the copy from this cache.
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, requested);
      // MoonBoard's half of "the list led to a copy": its link sends no
      // `Board Account Linked`. Not once the flag is off.
      if (isLogbookImportOnboardingLive()) {
        trackLogbookImportRequested('moonboard');
      }
    },
    [queryClient],
  );

  /** True once the link (and for MoonBoard the request) went through. */
  const submit = useCallback(
    async (brand: LogbookImportBrand, identifier: string, password: string): Promise<boolean> => {
      if (busyRef.current) {
        return false;
      }
      // Switched off here means switched off on the server too: say so without
      // sending the login anywhere.
      if (brand === 'moonboard' && !moonBoardImportEnabled) {
        setError({ kind: 'not-open' });
        return false;
      }
      const generation = captureAuthCredentialGeneration();
      const username = identifier.trim();
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        if (brand === 'moonboard') {
          await signInToMoonBoard(username, password, generation);
        } else {
          await signInToAurora(brand, username, password, generation);
        }
        void queryClient.invalidateQueries({ queryKey: LOGBOOK_IMPORTS_QUERY_KEY });
        return true;
      } catch (failure) {
        if (!(failure instanceof AccountChanged) && isAuthCredentialGenerationCurrent(generation)) {
          setError(signInErrorFor(failure, { brand, identifier: username, now: Date.now() }));
        }
        return false;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [moonBoardImportEnabled, queryClient, signInToAurora, signInToMoonBoard],
  );

  /** Editing a field clears a wrong-login message; a wait stays until it is over. */
  const fieldsEdited = useCallback(() => {
    setError((current) =>
      current?.kind === 'rate-limited' || current?.kind === 'unreachable' || current?.kind === 'not-open'
        ? current
        : null,
    );
  }, []);

  const reset = useCallback(() => setError(null), []);

  return { busy, error, submit, fieldsEdited, reset };
}
