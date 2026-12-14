import { createServer } from 'node:http';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PgBoss } from 'pg-boss';
import { count, inArray, min, sql } from 'drizzle-orm';
import { jobQueueTransactionAdapter } from '@boardsesh/db/background-jobs';
import { sprayWallDetections } from '@boardsesh/db/schema';
import { createDb, closePool } from '@boardsesh/db/client';
import { claimSprayDetection, finishSprayDetection, retrySprayDetectionAttempt } from '@boardsesh/db/queries';
import {
  SPRAY_DETECTION_QUEUE,
  SPRAY_DETECTION_COMPLETION_QUEUE,
  type SprayDetectionJob,
} from '@boardsesh/shared-schema';
import { detectorConfig } from './config';
import { InferenceRunner } from './inference';
import { detectionProposal } from './result';
import { WORK_LOOP_STALL_SECONDS, detectorJobQueueOptions, probeHasHung, workLoopAgeSeconds } from './queue';

async function main(): Promise<void> {
  const config = detectorConfig();
  const database = createDb();
  const [primary] = await database.execute<{ writable: boolean }>(
    sql`SELECT NOT pg_is_in_recovery() AND current_setting('transaction_read_only') = 'off' AS writable`,
  );
  if (!primary?.writable) {
    throw new Error('WRITABLE_PRIMARY_REQUIRED');
  }
  const storage = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const inference = new InferenceRunner(config.model);
  const boss = new PgBoss(detectorJobQueueOptions(config.databaseUrl));
  let ready = false;
  let stopping = false;
  let completed = 0;
  let failures = 0;
  let lastCompletedMs = 0;
  let lastQueueContact = 0;
  let pendingCount = 0;
  let oldestPendingAt: Date | null = null;
  let workLoopAge: number | null = null;
  let probeStartedAt: number | null = null;
  const processStartedAt = Date.now() / 1000;
  boss.on('error', () => {
    ready = false;
    console.error(JSON.stringify({ event: 'queue_connection_failed' }));
  });
  const health = createServer((request, response) => {
    const healthy = ready && inference.ready && Date.now() - lastQueueContact < 60_000;
    if (request.url === '/metrics') {
      response.setHeader('Content-Type', 'text/plain; version=0.0.4');
      response.end(
        `boardsesh_detector_ready ${healthy ? 1 : 0}\nboardsesh_detector_completed_total ${completed}\nboardsesh_detector_failures_total ${failures}\nboardsesh_detector_last_duration_ms ${lastCompletedMs}\nboardsesh_detector_rss_bytes ${process.memoryUsage().rss}\nboardsesh_detector_pending ${pendingCount}\nboardsesh_detector_oldest_pending_seconds ${oldestPendingAt ? Math.max(0, (Date.now() - oldestPendingAt.getTime()) / 1000) : 0}\nboardsesh_detector_process_start_seconds ${processStartedAt}\nboardsesh_detector_work_loop_age_seconds ${workLoopAge ?? 0}\nboardsesh_detector_model_info{version="${config.model.version}",sha256="${config.model.weightsSha256}"} 1\n`,
      );
      return;
    }
    response.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ready: healthy, modelVersion: config.model.version }));
  });
  health.listen(config.healthPort, '0.0.0.0');
  await inference.start();
  await boss.start();
  await boss.work<SprayDetectionJob>(
    SPRAY_DETECTION_QUEUE,
    { localConcurrency: 1, batchSize: 1, pollingIntervalSeconds: 2 },
    async (jobs) => {
      for (const job of jobs) {
        const claim = await claimSprayDetection(database, job.data.detectionId, job.id);
        if (!claim) {
          continue;
        }
        const started = Date.now();
        try {
          if (claim.modelVersion !== config.model.version || claim.weightsSha256 !== config.model.weightsSha256) {
            throw new Error('MODEL_MISMATCH');
          }
          const object = await storage.send(new GetObjectCommand({ Bucket: config.bucket, Key: claim.photoKey }), {
            abortSignal: AbortSignal.timeout(20_000),
          });
          const cap = 20 * 1024 * 1024;
          if (!object.Body || (object.ContentLength ?? 0) > cap) {
            throw new Error('INVALID_PHOTO');
          }
          const chunks: Uint8Array[] = [];
          let bytes = 0;
          for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
            bytes += chunk.byteLength;
            if (bytes > cap) {
              throw new Error('PHOTO_TOO_LARGE');
            }
            chunks.push(chunk);
          }
          const result = await inference.run(Buffer.concat(chunks));
          const proposal = detectionProposal(result, { width: claim.photoWidth, height: claim.photoHeight });
          if (
            await finishSprayDetection(database, claim.id, claim.attemptToken, proposal, async (transaction) => {
              // The backend migrator creates this queue. A detector deployed ahead
              // of it still commits the holds: the climber's progress row shows
              // "ready", and device registration catches the notification up later.
              if (!(await boss.getQueue(SPRAY_DETECTION_COMPLETION_QUEUE))) {
                console.warn(JSON.stringify({ event: 'completion_queue_missing' }));
                return;
              }
              const queued = await boss.send(
                SPRAY_DETECTION_COMPLETION_QUEUE,
                { detectionId: claim.id },
                { db: jobQueueTransactionAdapter(transaction), retryLimit: 10, retryDelay: 30, retryBackoff: true },
              );
              if (!queued) {
                throw new Error('COMPLETION_ENQUEUE_FAILED');
              }
            })
          ) {
            completed++;
          }
          lastCompletedMs = Date.now() - started;
          console.info(
            JSON.stringify({
              event: 'detection_finished',
              modelVersion: config.model.version,
              durationMs: lastCompletedMs,
              candidateCount: proposal.candidates.length,
              rssBytes: process.memoryUsage().rss,
            }),
          );
        } catch {
          failures++;
          await retrySprayDetectionAttempt(database, claim.id, claim.attemptToken);
          // pg-boss persists thrown errors. Never include private keys, URLs or image bytes.
          throw new Error('DETECTION_FAILED');
        }
      }
    },
  );
  const probe = async () => {
    workLoopAge = workLoopAgeSeconds(boss.getWipData(), SPRAY_DETECTION_QUEUE, Date.now());
    if (!stopping && workLoopAge !== null && workLoopAge >= WORK_LOOP_STALL_SECONDS) {
      // A stuck loop never recovers in place, and a graceful stop would wait on
      // the same stuck call. Exit so Docker's restart policy starts a fresh
      // process; a claimed job's attempt token fences anything it left behind.
      console.error(JSON.stringify({ event: 'work_loop_stalled', ageSeconds: Math.round(workLoopAge) }));
      process.exit(1);
    }
    if (probeStartedAt !== null) {
      // The previous probe is still waiting. A failing database rejects within
      // the queue's 30 s deadline, so only a hung socket keeps it this long, and
      // the Drizzle pool has no read deadline to free it.
      if (!stopping && probeHasHung(probeStartedAt, Date.now())) {
        console.error(JSON.stringify({ event: 'probe_stalled' }));
        process.exit(1);
      }
      return;
    }
    probeStartedAt = Date.now();
    try {
      // Both queues must exist: a missing completion queue means the backend
      // migrator has not run for this release yet.
      if (!(await boss.getQueue(SPRAY_DETECTION_QUEUE)) || !(await boss.getQueue(SPRAY_DETECTION_COMPLETION_QUEUE))) {
        throw new Error('QUEUE_MISSING');
      }
      const [backlog] = await database
        .select({ pending: count(), oldest: min(sprayWallDetections.createdAt) })
        .from(sprayWallDetections)
        .where(inArray(sprayWallDetections.status, ['pending', 'running']));
      pendingCount = backlog.pending;
      oldestPendingAt = backlog.oldest;
      lastQueueContact = Date.now();
      ready = !stopping;
    } catch {
      ready = false;
    } finally {
      probeStartedAt = null;
    }
  };
  // Start the heartbeat first, so a first probe that hangs is still caught.
  const heartbeat = setInterval(() => {
    void probe();
  }, 15_000);
  heartbeat.unref();
  await probe();
  const shutdown = async () => {
    if (stopping) {
      return;
    }
    stopping = true;
    ready = false;
    clearInterval(heartbeat);
    const deadline = setTimeout(() => process.exit(1), 130_000);
    deadline.unref();
    await boss.stop({ graceful: true, close: true, timeout: 115_000 });
    await inference.stop();
    storage.destroy();
    await closePool();
    health.close();
    clearTimeout(deadline);
  };
  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
}

void main().catch(() => {
  console.error(JSON.stringify({ event: 'detector_start_failed' }));
  process.exit(1);
});
