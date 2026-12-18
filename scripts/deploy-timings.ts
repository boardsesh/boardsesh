import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const runSchema = z.object({
  id: z.number(),
  head_sha: z.string(),
  created_at: z.iso.datetime(),
  conclusion: z.string(),
  run_attempt: z.number(),
});

const stepSchema = z.object({
  name: z.string(),
  started_at: z.iso.datetime().nullable(),
  completed_at: z.iso.datetime().nullable(),
  conclusion: z.string().nullable(),
});

const jobSchema = stepSchema.extend({ created_at: z.iso.datetime(), steps: z.array(stepSchema).optional() });
type Run = z.infer<typeof runSchema>;
type Job = z.infer<typeof jobSchema>;

const deployers = new Set([
  'deploy-production-backend',
  'deploy-web-railway',
  'deploy-app-web',
  'deploy-cloudflare',
  'deploy-docs',
  'promote-mobile-ota',
  'promote-early-mobile-ota',
]);

function seconds(start: string, end: string) {
  return (Date.parse(end) - Date.parse(start)) / 1000;
}

export function measureRelease(run: Run, jobs: Job[]) {
  const successful = jobs.filter((job) => job.conclusion === 'success');
  const services = successful
    .filter((job) => deployers.has(job.name))
    .map((job) => job.name)
    .sort();
  if (run.conclusion !== 'success' || services.length === 0) {
    return null;
  }

  const timings = successful.map((job) => {
    if (!job.started_at || !job.completed_at) {
      throw new Error(`Missing timestamps for ${job.name}`);
    }
    return {
      name: job.name,
      queue: seconds(job.created_at, job.started_at),
      duration: seconds(job.started_at, job.completed_at),
      finish: seconds(run.created_at, job.completed_at),
      steps: (job.steps ?? []).flatMap((step) =>
        step.started_at && step.completed_at && step.conclusion !== 'skipped'
          ? [{ name: step.name, duration: seconds(step.started_at, step.completed_at) }]
          : [],
      ),
    };
  });
  const gates = timings.filter((job) => deployers.has(job.name) || job.name === 'verify-mobile-ota');
  return {
    run: run.id,
    sha: run.head_sha,
    createdAt: run.created_at,
    attempt: run.run_attempt,
    services,
    seconds: Math.max(...gates.map((job) => job.finish)),
    // A best-effort changelog push can fail after the last verified service.
    lastJobSeconds: Math.max(
      ...jobs.flatMap((job) =>
        job.conclusion !== 'skipped' && job.completed_at ? [seconds(run.created_at, job.completed_at)] : [],
      ),
    ),
    timings,
  };
}

export function distribution(durations: number[]) {
  if (!durations.length) {
    return null;
  }
  const sorted = [...durations].sort((left, right) => left - right);
  const count = sorted.length;
  return {
    count,
    median: (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2,
    p90: sorted[Math.ceil(count * 0.9) - 1],
    underFiveMinutes: sorted.filter((duration) => duration < 300).length,
  };
}

function github(path: string): unknown {
  return JSON.parse(
    execFileSync('gh', ['api', 'repos/boardsesh/boardsesh/actions/' + path], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }),
  );
}

function readJobs(run: Run) {
  const jobs: Job[] = [];
  for (let page = 1; ; page++) {
    const result = z
      .object({ jobs: z.array(jobSchema), total_count: z.number() })
      .parse(github(`runs/${run.id}/jobs?filter=latest&per_page=100&page=${page}`));
    jobs.push(...result.jobs);
    if (jobs.length >= result.total_count) {
      return jobs;
    }
    if (!result.jobs.length) {
      throw new Error('Incomplete job history');
    }
  }
}

const listedRun = runSchema.extend({
  head_branch: z.string().nullable(),
  event: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
});

function report(windowSize: number) {
  if (!Number.isInteger(windowSize) || windowSize < 1 || windowSize > 100) {
    throw new Error('Use a window of 1–100 deployments');
  }
  const releases: NonNullable<ReturnType<typeof measureRelease>>[] = [];
  const excluded: { run: number; reason: string }[] = [];
  // Filter locally like production-deploy.yml. GitHub search can lag behind recent pushes.
  const seen = new Set<number>();
  for (let page = 1; releases.length < windowSize * 2; page++) {
    const { workflow_runs: runs } = z
      .object({ workflow_runs: z.array(listedRun) })
      .parse(github(`workflows/production-deploy.yml/runs?per_page=100&page=${page}`));
    for (const entry of runs) {
      if (
        seen.has(entry.id) ||
        entry.event !== 'push' ||
        entry.status !== 'completed' ||
        entry.head_branch !== 'main'
      ) {
        continue;
      }
      seen.add(entry.id);
      const run = runSchema.parse(entry);
      const release = run.conclusion === 'success' ? measureRelease(run, readJobs(run)) : null;
      if (release) {
        releases.push(release);
      } else {
        excluded.push({ run: run.id, reason: run.conclusion === 'success' ? 'no deployment' : run.conclusion });
      }
      if (releases.length === windowSize * 2) {
        break;
      }
    }
    if (runs.length < 100) {
      break;
    }
  }
  const durations = releases.map((release) => release.seconds);
  return {
    windowSize,
    latest: distribution(durations.slice(0, windowSize)),
    previous: distribution(durations.slice(windowSize)),
    excluded,
    releases,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(report(Number(process.argv[2] ?? 30)), null, 2));
}
