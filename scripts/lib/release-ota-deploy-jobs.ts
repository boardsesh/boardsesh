/** Did a failed main deployment still put its mobile update on production? */
import { object } from './ota-publish-protocol.ts';
import { githubId, type TrustedWorkflowRun } from './ota-stable-github.ts';

/**
 * Every production-deploy.yml job between the export and the live update. One web job can
 * fail the whole run after these pass. `verify-mobile-ota` also passes when promotion was
 * rightly skipped, so the promotion itself is required too. A renamed job is refused.
 */
export const MOBILE_DEPLOY_JOBS = [
  'stage-mobile-ota / stage ios',
  'stage-mobile-ota / stage android',
  'stage-mobile-ota / assemble-stage',
  'promote-early-mobile-ota',
  'promote-mobile-ota',
  'verify-mobile-ota',
] as const;

export type Api = (path: string) => Promise<unknown>;
type DeployAttempt = Pick<TrustedWorkflowRun, 'runId' | 'runAttempt' | 'headSha'>;

/** False when a mobile job did not succeed. Throws when the listing cannot prove either answer. */
export async function mobileUpdateDeployed(api: Api, run: DeployAttempt): Promise<boolean> {
  const listing = object(
    await api(`/actions/runs/${run.runId}/attempts/${run.runAttempt}/jobs?per_page=100`),
    'Deployment jobs',
  );
  if (!Array.isArray(listing.jobs) || listing.total_count !== listing.jobs.length) {
    throw new Error(`Incomplete job listing for deployment ${run.runId}.`);
  }
  const jobIds = new Set<number>();
  const jobs = listing.jobs.map((input) => {
    const job = object(input, 'Deployment job');
    const jobId = githubId(job.id, 'Deployment job ID');
    if (
      jobIds.has(jobId) ||
      job.run_id !== run.runId ||
      job.run_attempt !== run.runAttempt ||
      job.head_sha !== run.headSha
    ) {
      throw new Error(`Job ${jobId} does not belong to deployment ${run.runId}.`);
    }
    jobIds.add(jobId);
    return job;
  });
  return MOBILE_DEPLOY_JOBS.every((name) => {
    const matches = jobs.filter((job) => job.name === name);
    return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success';
  });
}
