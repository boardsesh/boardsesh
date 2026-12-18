import { describe, expect, it } from 'vite-plus/test';
import { distribution, measureRelease } from '../deploy-timings';

const timestamp = (seconds: number) => new Date(seconds * 1000).toISOString();
const run = { id: 1, head_sha: 'test', created_at: timestamp(0), run_attempt: 1, conclusion: 'success' };
function job(name: string, finish: number) {
  return {
    name,
    created_at: timestamp(3),
    started_at: timestamp(5),
    completed_at: timestamp(finish),
    conclusion: 'success',
  };
}
describe('production deployment timing', () => {
  it('counts queueing and parallel services up to final verification, excluding notifications', () => {
    const result = measureRelease(run, [
      job('deploy-app-web', 180),
      job('promote-early-mobile-ota', 195),
      job('verify-mobile-ota', 200),
      job('notify-success', 250),
    ]);
    expect(result).toMatchObject({
      seconds: 200,
      lastJobSeconds: 250,
      services: ['deploy-app-web', 'promote-early-mobile-ota'],
    });
    expect(result?.timings[0]).toMatchObject({ queue: 2, duration: 175, finish: 180 });
  });
  it('includes a failed follow-up only in the workflow duration', () => {
    const result = measureRelease(run, [
      job('deploy-app-web', 180),
      { ...job('push-promoted-changelog', 260), conclusion: 'failure' },
      { ...job('notify-failure', 265), conclusion: 'skipped' },
      { ...job('unfinished', 300), completed_at: null, conclusion: null },
    ]);
    expect(result).toMatchObject({ seconds: 180, lastJobSeconds: 260 });
  });
  it('does not count failed, held or build-only runs', () => {
    expect(measureRelease({ ...run, conclusion: 'failure' }, [job('deploy-app-web', 100)])).toBeNull();
    expect(
      measureRelease(run, [job('build-web', 90), { ...job('deploy-web-railway', 95), conclusion: 'skipped' }]),
    ).toBeNull();
  });
  it('keeps slow rollouts and counts only durations strictly under five minutes', () => {
    expect(distribution([600, 299, 120, 300])).toEqual({ count: 4, median: 299.5, p90: 600, underFiveMinutes: 2 });
    expect(distribution([120, 301, 300])?.median).toBe(300);
    expect(distribution([])).toBeNull();
  });
});
