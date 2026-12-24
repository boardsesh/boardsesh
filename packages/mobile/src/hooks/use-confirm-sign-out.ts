import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getOutboxSummary } from '@boardsesh/offline-sync';
import { useAuth } from '../providers/auth-provider';
import { useConfirm } from '../providers/dialog-provider';
import { getDatabaseHandle } from '../db';
import { getSchemaDowngrade } from '../db/schema-downgrade';
import { hasDownloadedBoardData } from '../db/queries/board-download-status';
import { compTapsWaitingCount } from '../lib/comps/comp-score-outbox-store';
import { reportError } from '../lib/error-reporting';
import { videosLeftToSend } from '../lib/video-post/posts-at-work';
import { showSignOutFailure } from '../lib/sign-out-failure-alert';

/**
 * The manual sign-out flow: say what leaving costs, then run it.
 *
 * Sign-out is destructive in two ways nobody can see from the button —
 * `purgeLocalDataForSignOut` deletes the downloaded board catalogs and the offline
 * logbook, and any writes still queued go with them (issue #3621). Both entry points
 * (the More tab and the user drawer) go through here so the warning cannot drift
 * apart from one of them again; the drawer used to sign out on the first tap with no
 * confirmation at all.
 *
 * Unless the initiating route cancels preparation, it confirms and composes the
 * message from what is actually true for this device: the downloaded-boards sentence
 * only when a catalog is really on disk, the unsynced-writes sentence only when the
 * queue isn't empty, the failed-writes sentence only when something has dead-lettered,
 * and otherwise the plain "you'll need to sign in again".
 *
 * Pending and dead-lettered writes are counted separately because they are lost in
 * different ways and the user can act on them differently. A pending write still gets
 * an attempt (see the drain below); a dead letter has already exhausted its retries,
 * so nothing at sign-out will send it — its only route home is Retry sync on the More
 * tab, which is what the copy points at. The wipe DELETEs `pending_mutations` whole,
 * so counting only `status = 'pending'` told a user whose queue was entirely
 * dead-lettered that there was nothing to lose, moments before deleting exactly the
 * writes the app had already flagged as in trouble.
 *
 * No drain here. `signOut` already runs one bounded best-effort drain of its own
 * (3s), so draining before the dialog would mean two drains and a user who meant to
 * cancel staring at a spinner first. The consequence is that the count shown is
 * pre-drain and can overstate the loss, which is why the copy promises an attempt to
 * sync rather than a guaranteed discard. The exact post-drain number goes to
 * analytics from inside the wipe's own transaction.
 *
 * The confirm lives in this hook rather than in AuthProvider's `signOut` on purpose.
 * The forced paths — the interceptor's failed-refresh 401 and checkAuth's proactive
 * expiry — reach the cleanup directly and have no meaningful moment to ask (the token
 * is already dead), so putting the dialog in the provider would mean an opt-out flag
 * on every one of them.
 *
 * One state gets a different dialog: the offline database belongs to a newer app
 * version than the one running (db/schema-downgrade). Nothing can be read from it,
 * so none of the sentences above can be composed, and sign-out cannot drain or
 * wipe it either. The rows stay in the file under the owner stamp, which clears
 * them, queued sends included, if a DIFFERENT account is the next to sign in on a
 * version that can open it. That is the one thing worth saying, so the dialog says
 * it, with staying as the default and leaving as the destructive choice.
 */
/**
 * Run one dialog probe on its own. A read that fails costs its own sentence and
 * nothing more: the other probes still run, and whatever already came back keeps its
 * answer. One catch around both reads meant a single locked table — the "database is
 * locked" this device hits under contention — threw away an outbox count that had
 * already been read and skipped the probe behind it, so the dialog went quiet about
 * data the wipe was still about to delete.
 */
async function probeOrNull<Result>(read: () => Promise<Result>, signal?: AbortSignal): Promise<Result | null> {
  if (signal?.aborted) {
    return null;
  }
  let onAbort: (() => void) | undefined;
  try {
    if (!signal) {
      return await read();
    }
    const aborted = new Promise<null>((resolve) => {
      onAbort = () => resolve(null);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    // The read itself may not support cancellation. Racing releases the flow
    // promptly while Promise.race still handles any late read rejection.
    return await Promise.race([read(), aborted]);
  } catch {
    return null;
  } finally {
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export function useConfirmSignOut(): (signal?: AbortSignal) => Promise<void> {
  const confirm = useConfirm();
  const { signOut } = useAuth();
  const { t } = useTranslation('common');
  // A double-tap must not stack two dialogs or two sign-outs. Held only for the
  // duration of one flow (see the finally) so a cancel — or a sign-out that resolves
  // without navigating away — leaves the button usable for a retry.
  const inFlightRef = useRef(false);

  return useCallback(
    async (signal?: AbortSignal) => {
      if (signal?.aborted || inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      try {
        if (getSchemaDowngrade() !== null) {
          const leaving = await confirm({
            title: t('mobile.settings.signOut.title'),
            message: t('mobile.settings.signOut.downgradeMessage'),
            confirmLabel: t('mobile.settings.signOut.downgradeConfirm'),
            cancelLabel: t('mobile.settings.signOut.downgradeCancel'),
            destructive: true,
          });
          if (!leaving) {
            return;
          }
          await signOut('manual');
          return;
        }

        // No handle means offline storage never initialised this session, so there is
        // nothing local to lose. A read failure is not a reason to skip the warning —
        // that probe falls back to "nothing to report" and the dialog still opens.
        const localDb = getDatabaseHandle();
        // One grouped read for both counts — the same gauge the sign-out drain gate
        // and the outbox telemetry use, so the dialog can't disagree with them.
        const outbox = localDb ? await probeOrNull(() => getOutboxSummary(localDb), signal) : null;
        if (signal?.aborted) {
          return;
        }
        // The honest signal for the boards sentence is whether a catalog is on disk
        // (what the wipe deletes), NOT the syncEnabledBoards toggle list: a
        // feature-flag rollback clears the list while the rows remain, and those
        // users lose the most. See hasDownloadedBoardData.
        const hasDownloads = localDb
          ? ((await probeOrNull(() => hasDownloadedBoardData(localDb), signal)) ?? false)
          : false;
        if (signal?.aborted) {
          return;
        }
        const pendingCount = outbox?.pendingCount ?? 0;
        const deadLetterCount = outbox?.deadLetterCount ?? 0;
        // A judge's comp taps stay saved under this account (comp-score-outbox-store.ts).
        const compTaps = compTapsWaitingCount();
        const videos = videosLeftToSend();

        const message = [
          hasDownloads ? t('mobile.settings.signOut.messageOffline') : t('mobile.settings.signOut.message'),
          ...(pendingCount > 0 ? [t('mobile.settings.signOut.pendingMessage', { count: pendingCount })] : []),
          ...(deadLetterCount > 0 ? [t('mobile.settings.signOut.failedMessage', { count: deadLetterCount })] : []),
          ...(compTaps > 0 ? [t('mobile.settings.signOut.compTapsMessage', { count: compTaps })] : []),
          ...(videos > 0 ? [t('mobile.settings.signOut.videosMessage', { count: videos })] : []),
        ].join('\n\n');

        // Closing Account cancels only preparation. Once the climber confirms,
        // sign-out and its failure handling must finish even if the route closes.
        if (signal?.aborted) {
          return;
        }
        const confirmed = await confirm({
          title: t('mobile.settings.signOut.title'),
          message,
          confirmLabel: t('mobile.settings.signOut.confirm'),
          cancelLabel: t('mobile.settings.signOut.cancel'),
          destructive: true,
        });
        if (!confirmed) {
          return;
        }

        await signOut('manual');
      } catch (error) {
        reportError(error);
        showSignOutFailure(t('mobile.settings.signOut.failureTitle'), t('mobile.settings.signOut.failure'));
      } finally {
        inFlightRef.current = false;
      }
    },
    [confirm, signOut, t],
  );
}
