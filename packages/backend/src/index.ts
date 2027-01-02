// MUST be the first import: initializes Sentry + loads dotenv before any
// instrumented module (HTTP, Postgres, Redis) is required.
import './instrument';
// Second, before anything that builds a Postgres pool.
import './request-pool-defaults';
import * as Sentry from '@sentry/node';
import { startServer } from './server';
import { redisClientManager } from './redis/client';
import { closePool, closeReadPool } from '@boardsesh/db/client';
import { closeCredentialDatabase } from './auth/credential-database';
import { closeDatabasePools } from './shutdown-database-pools';
import { closeAdmissionPool } from './auth/admission-pool';
import { shutdownPosthog } from './services/analytics/posthog';
import { logger } from './utils/logger';
import { printUncaughtErrors } from './lib/uncaught-errors';
import { FORCE_SHUTDOWN_TIMEOUT_MS } from './shutdown-timing';
import { startJobQueue, stopJobQueue, stopJobQueueWorkers } from './services/job-queue';
import { startFeedbackGithubConversations } from './services/feedback-github-conversations';
import { startSprayDetectionNotifications } from './services/spray-detection-notifications';
import { startSprayDetectionMaintenance } from './services/spray-detection-maintenance';
import { startBackgroundJobMaintenance } from './services/background-job-maintenance';
import { startBatchSchedules } from './services/batch-schedules';
import { db } from './db/client';
import { startPopularBoardConfigsRefresh } from './services/popular-board-configs';
import { startClimbPopularityRefresh } from './services/climb-popularity-refresh';
import { startMoonBoardOpinionRepair } from './services/moonboard-opinion-repair';
import { startContributionPoints } from './services/contribution-points/worker';
import { startDirectoryReportSweep } from './services/directory-report-sweep';
import { startLogbookArrivalSweep } from './services/logbook-import/arrival-sweep';
import { startReferralSweep } from './services/referrals/sweep';
import { startYearRecapPushSweep } from './services/year-recap-push/sweep';
import { startHostedBetaCleanup } from './services/hosted-beta/lifecycle';
import { startCompStaleSweep } from './services/comp-stale-sweep';
import { startCompLogbookWorker } from './services/comp-logbook/worker';
import { startDirectoryReportsFlagRefresh } from './services/directory-reports-flag';
import { startGymGuestWifiFlagRefresh } from './services/gym-guest-wifi-flag';
import { startGymNoticesFlagRefresh } from './services/gym-notices-flag';
import { startContributionPointsFlagRefresh } from './services/contribution-points/read-flag';
import { logPartnerRegistrationStateAtBoot } from './services/partner-registration-flag';
import { startPlaylistGradeSummaryRefresh } from './services/playlist-grade-summary-refresh';
import { startPartnerOAuthSweep } from './services/partner-oauth-sweep';
import { startPartnerConnectionNotices } from './services/partner-connection-notices';
import { startAppWorkoutMaintenance, startSessionInactivityMaintenance } from './services/app-workout-maintenance';
import { startPartnerWebhooks } from './services/partner-webhooks/worker';
import { startPosthogPersonDeletion } from './services/analytics/posthog-person-deletion';
import { startAccountPictureRemoval } from './services/account-picture-removal';
import { assertNativeRevocationActivationConfiguration } from './auth/authority/native-revocation-configuration';
import { qualifyIdentityMirrorAtStartup } from './auth/authority/mirror-activation';
import { assertWebSessionWriterActivationConfiguration } from './auth/current-store/web-session-configuration';
import { assertCutoffEnforcementConfiguration } from './auth/current-store/authority-configuration';
import { assertBrowserSessionModeConfiguration } from './auth/authority/browser-session-mode';
import { assertAccountGuessLimitConfiguration } from './auth/password-guess-limit';
import { closePasswordGuessPool } from './auth/password-guess-pool';

// Behind `instrument`, whose handlers do this where Sentry is on.
printUncaughtErrors();

async function main() {
  // Before anything listens: a staged writer under AUTH_CUTOFF_ENFORCEMENT=observe
  // would bump generations no reader enforces (docs/auth/better-auth-migration.md).
  assertCutoffEnforcementConfiguration();
  assertNativeRevocationActivationConfiguration();
  assertWebSessionWriterActivationConfiguration();
  assertBrowserSessionModeConfiguration();
  assertAccountGuessLimitConfiguration();
  // Off (the default) runs no query. On qualifies against the database and
  // otherwise throws one fixed code and the process exits; after an authority
  // switch it boots inert instead (docs/auth/better-auth-identity-mirror.md).
  const identityMirror = await qualifyIdentityMirrorAtStartup();
  if (identityMirror?.state === 'qualified') {
    logger.info(`[IdentityMirror] Qualified at writer epoch ${identityMirror.authority.epoch}`);
  } else if (identityMirror?.state === 'inert')
  // An error, so Sentry records every boot in this state.
  {
    logger.error(
      `[IdentityMirror] Inert (${identityMirror.reason}): mirrored credential writes refuse until a redeploy with AUTH_IDENTITY_MIRROR=off or the current CURRENT_STORE_AUTH_WRITER_EPOCH`,
    );
  }

  // The durable job queue (docs/integrations/partner-workouts-internal.md, "The job queue").
  //
  // Started HERE and not in `startServer()` on purpose. The queue is a property
  // of the process, not of a server instance: it holds its own Postgres pool and
  // polls on a timer, and `startServer()` is called by hundreds of tests that
  // want an HTTP/WS surface and no background work. Starting it there added
  // enough connection pressure to make an unrelated suite flake. Its own tests
  // call `startJobQueue()` directly, which is the honest way to test it.
  //
  // And BEFORE `startServer()`, which starts listening: a mutation that
  // enqueues inside its transaction (account deletion queues the PostHog
  // erasure) must never find the queue missing. A missed erasure enqueue
  // cannot be recovered once the user row is gone.
  const jobQueue = await startJobQueue();
  // The `directory-reports` flag's first answer, before anything that reads it
  // without waiting starts: the server's mutations and the push worker
  // (services/directory-reports-flag.ts). Kept warm from here on. Never throws.
  await startDirectoryReportsFlagRefresh();
  // The same for `contribution-points`: Codex's referral writes read it
  // without waiting (contributors). Also `contribution-points-public` and
  // `contribution-points-public-signed-out`, kept warm the same way, so a
  // profile that selects the public rung rarely waits on PostHog for them.
  await startContributionPointsFlagRefresh();
  // And for `gym-notices`: Home and the gym page read it without waiting.
  await startGymNoticesFlagRefresh();
  // And for `gym-guest-wifi`: the same two screens.
  await startGymGuestWifiFlagRefresh();
  // One line saying whether new partner app registration starts open or
  // paused, and why (services/partner-registration-flag.ts). Never throws.
  await logPartnerRegistrationStateAtBoot();
  const { wss, httpServer, cleanupIntervals, shutdownServices } = await startServer();
  await startSprayDetectionMaintenance(jobQueue);
  await startSprayDetectionNotifications(jobQueue);
  await startFeedbackGithubConversations(jobQueue);
  await startBackgroundJobMaintenance(jobQueue, db);
  // Not fatal: without it no family schedule fires, which is also the state
  // with every family in BATCH_FAMILIES_DISABLED. Work already queued is unaffected.
  await startBatchSchedules(jobQueue, db).catch((error: unknown) => {
    logger.error('[BatchSchedules] Could not register family schedules', { error });
  });
  // Not fatal: without the job the rail keeps serving the list already in
  // Redis, which is a better outcome than a backend that will not boot.
  await startPopularBoardConfigsRefresh(jobQueue).catch((error: unknown) => {
    logger.error('[PopularConfigs] Could not register the refresh job', { error });
  });
  // Not fatal either: without the job the popular sort keeps reading the
  // table as last refreshed, or the old aggregation for a board never built.
  await startClimbPopularityRefresh(jobQueue).catch((error: unknown) => {
    logger.error('[ClimbPopularity] Could not register the refresh job', { error });
  });
  await startMoonBoardOpinionRepair(jobQueue).catch(() => {
    logger.error('[MoonBoardOpinions] Could not register the repair job');
  });
  // Not fatal: without the worker no contribution points are written; its cursor
  // waits, and the next replica that registers it catches up from there.
  await startContributionPoints(jobQueue).catch((error: unknown) => {
    logger.error('[ContributionPoints] Could not register the worker', { error });
  });
  // Not fatal: without the sweep, reports wait for the next replica that
  // registers it: no reminders, no hand-off to the admin queue, no digest.
  await startDirectoryReportSweep(jobQueue).catch((error: unknown) => {
    logger.error('[DirectoryReports] Could not register the sweep job', { error });
  });
  // Not fatal: without the sweep, finished logbook imports send no "logbook is in"
  // push until a replica registers it. The imports themselves are unaffected.
  await startLogbookArrivalSweep(jobQueue).catch((error: unknown) => {
    logger.error('[LogbookArrival] Could not register the sweep job', { error });
  });
  await startReferralSweep(jobQueue).catch((error: unknown) => {
    logger.error('Could not schedule referral progress checks', { error });
  });
  // Not fatal: without it no year recap push goes out until a replica registers it.
  await startYearRecapPushSweep(jobQueue).catch((error: unknown) => {
    logger.error('[YearRecapPush] Could not register the sweep job', { error });
  });
  await startHostedBetaCleanup(jobQueue).catch((error: unknown) => {
    logger.error('[HostedBeta] Could not register cleanup', { error });
  });
  // Not fatal: without it a comp category nobody ended stays live until a host ends it.
  await startCompStaleSweep(jobQueue).catch((error: unknown) => {
    logger.error('[CompStaleSweep] Could not register the sweep job', { error });
  });
  // Not fatal: without the worker, comp results wait in the queue until a replica works them.
  await startCompLogbookWorker(jobQueue).catch((error: unknown) => {
    logger.error('[CompLogbook] Could not register the logbook writer', { error });
  });
  // Not fatal: without the job, summaries still follow every climb added or
  // removed through the app; only upstream grade drift and synced circuits wait.
  await startPlaylistGradeSummaryRefresh(jobQueue).catch((error: unknown) => {
    logger.error('[PlaylistGradeSummaries] Could not register the refresh job', { error });
  });
  // Not fatal: without the sweep, expired partner OAuth rows wait for the next
  // replica that registers it. Nothing a request reads depends on it.
  await startPartnerOAuthSweep(jobQueue).catch((error: unknown) => {
    logger.error('[PartnerOAuthSweep] Could not register the sweep job', { error });
  });
  await startPartnerConnectionNotices(jobQueue).catch((error: unknown) => {
    logger.error('[PartnerConnectionNotices] Could not register notification delivery', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  });
  await startSessionInactivityMaintenance(jobQueue).catch((error: unknown) => {
    logger.error('[SessionInactivity] Could not register the inactivity job', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  });
  await startAppWorkoutMaintenance(jobQueue).catch((error: unknown) => {
    logger.error('[AppWorkoutMaintenance] Could not register the expiry job', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  });
  await startPartnerWebhooks(jobQueue).catch((error: unknown) => {
    logger.error('[PartnerWebhooks] Could not register delivery workers', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  });
  // Not fatal: a queued erasure waits up to 14 days for a worker
  // (`retentionSeconds` on the queue; a finished one is kept 7 days), and the
  // next replica that registers the worker sends it.
  await startPosthogPersonDeletion(jobQueue).catch((error: unknown) => {
    logger.error('[PostHogErasure] Could not register the PostHog person deletion worker', { error });
  });
  // Not fatal, for the same reason: a queued removal waits up to 14 days too.
  await startAccountPictureRemoval(jobQueue).catch((error: unknown) => {
    logger.error('[AccountPicture] Could not register the picture removal worker', { error });
  });

  let shuttingDown = false;

  async function shutdown() {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    logger.info('\nShutting down Boardsesh Daemon...');

    // Force exit if the graceful shutdown stalls (see shutdown-timing.ts)
    const forceTimer = setTimeout(() => {
      logger.info('Forcing shutdown...');
      void Sentry.flush(2000).finally(() => process.exit(1));
    }, FORCE_SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    // Stop accepting new connections before anything slow runs. `close()` only
    // shuts the listener — its callback waits for the already-open connections
    // to finish — so start it here and await the result at the end.
    //
    // The ordering matters. `wss.close()` below does not resolve until every
    // client is gone (the server is attached via `options.server`, so ws waits
    // on `clients.size`), and a peer that never answers our close frame keeps
    // it pending past FORCE_SHUTDOWN_TIMEOUT_MS — ws only gives up on the close
    // handshake after 30s. So with the listener closed *after* the WebSocket
    // teardown, the force exit fires first and the process spends its whole
    // final 10s still accepting HTTP requests it then severs — the exact
    // failure this shutdown path exists to prevent.
    //
    // No `closeIdleConnections()` call. `close()` is documented to close
    // "all connections ... which are not sending a request or waiting for a
    // response" (nodejs.org/api/http.html#serverclosecallback, changed in
    // v19.0.0: "closes idle connections before returning"), and package.json
    // pins Node 22.
    const httpServerClosed = new Promise<void>((resolve) => {
      httpServer.close((closeError) => {
        // close() reports problems (notably "server was not open") through this
        // argument rather than by throwing. Log it, but resolve either way:
        // everything after the await — Redis disconnect, DB pool close, Sentry
        // flush — has to run regardless, and rejecting would skip all of it.
        if (closeError) {
          logger.warn('HTTP server close reported an error:', closeError);
        } else {
          logger.info('HTTP server closed');
        }
        resolve();
      });
    });

    // Stop periodic tasks
    cleanupIntervals();

    // Stop the queue's workers and timers now. Graceful, so an in-flight job
    // finishes rather than being orphaned into the supervisor's reclaim window
    // on every deploy; bounded, so a wedged handler cannot hold the drain open
    // past Railway's `drainingSeconds`. Sends keep working: WebSocket mutations
    // still run until the sockets close below, and one that enqueues in its
    // transaction (account deletion) must not find the queue gone. The pool
    // closes after the WebSocket and HTTP servers have.
    try {
      await stopJobQueueWorkers();
    } catch (error) {
      logger.error('Error stopping the job queue workers:', error);
    }

    // Shutdown EventBroker + RoomManager (flushes pending writes)
    await shutdownServices();

    // Close WebSocket connections
    wss.clients.forEach((client) => {
      client.close(1000, 'Server shutting down');
    });

    // Wait for WS and HTTP servers to close before touching the DB pool
    await new Promise<void>((resolve) => {
      wss.close((closeError) => {
        // Same contract as the HTTP close above: surface the error, keep going.
        if (closeError) {
          logger.warn('WebSocket server close reported an error:', closeError);
        } else {
          logger.info('WebSocket server closed');
        }
        resolve();
      });
    });

    await httpServerClosed;

    // No mutation runs any more, so nothing can enqueue: close the queue's
    // pool before the pools it shares a database with.
    try {
      await stopJobQueue();
    } catch (error) {
      logger.error('Error stopping the job queue:', error);
    }

    // Disconnect from Redis
    await redisClientManager.disconnect();

    // Close database connection pools (primary + read replica + admission).
    // Admission goes last: nothing reads through it once the servers are closed,
    // and its bounded close can never hold up the others.
    if (
      await closeDatabasePools({
        credential: closeCredentialDatabase,
        read: closeReadPool,
        primary: closePool,
        admission: closeAdmissionPool,
        guessLimit: closePasswordGuessPool,
      })
    ) {
      logger.info('Database pools closed');
    } else {
      logger.warn('One or more database pools failed to close');
    }

    await shutdownPosthog();
    await Sentry.flush(2000);
    logger.info('Shutdown complete');
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(async (error) => {
  // logger.error forwards to Sentry via SentryWinstonTransport; no need for
  // an explicit captureException here. Keep the Sentry.flush so the event
  // makes it out before the process exits.
  logger.error('Failed to start server:', error);
  await Sentry.flush(2000);
  process.exit(1);
});
