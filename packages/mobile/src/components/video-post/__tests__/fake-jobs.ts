import { fakeStorage } from '../../../lib/video-post/__tests__/fake-storage';
import { createPostJobs, type PostJob, type PostJobs } from '../../../lib/video-post/post-jobs';

/** The real list of what is on its way into the queue. A test fakes the queue itself. */
let jobs: PostJobs;
export function resetJobs() {
  let made = 0;
  jobs = createPostJobs({
    makeId: () => `job-${(made += 1)}`,
    report: () => {},
    storage: fakeStorage(),
    isQueued: () => false,
    dropUncopied: () => {},
    session: () => 1,
  });
}
resetJobs();

export const addJobs = (added: readonly PostJob[]) => jobs.add(added);
export const jobsLeft = () => jobs.views();
/** Why the first one is not in the queue, in words. */
export const jobProblem = () => {
  const status = jobs.views()[0]?.status;
  return status?.kind === 'failed' && status.reason === 'not-queued' ? status.words : null;
};
export const tryJobAgain = () => jobs.tryAgain('job-1');
