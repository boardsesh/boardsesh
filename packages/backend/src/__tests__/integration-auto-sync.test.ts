import { describe, it, expect } from 'vite-plus/test';
import { classifyCreateFailure } from '../integrations/export-job';
import { exportState, mapExportRowToResult, type IntegrationExportRow } from '../integrations/export-service';
import { IntegrationHttpError } from '../integrations/strava';

describe('Strava create outcomes', () => {
  it.each([408, 500, 502, 503, 504])('does not retry ambiguous HTTP %s creates', (status) => {
    expect(classifyCreateFailure(new IntegrationHttpError('provider error', status))).toBe('uncertain');
  });
  it.each([400, 401, 403, 422])('allows deliberate retry after a definite HTTP %s rejection', (status) => {
    expect(classifyCreateFailure(new IntegrationHttpError('provider error', status))).toBe('rejected');
  });
  it('schedules rate-limit rejections separately from other failures', () => {
    expect(classifyCreateFailure(new IntegrationHttpError('busy', 429))).toBe('rate_limited');
  });
  it('does not assume a network failure means the activity was not created', () => {
    expect(classifyCreateFailure(new TypeError('fetch failed'))).toBe('uncertain');
  });
});

describe('durable export status', () => {
  it('does not show a pending legacy claim as successful', () => {
    expect(exportState({ status: 'pending', snapshot: null })).toBe('UNCERTAIN');
  });
  it('does not make legacy failures automatically retryable', () => {
    expect(exportState({ status: 'error', snapshot: null })).toBe('UNCERTAIN');
  });
  it('exposes no synced timestamp for an upload that has not succeeded', () => {
    const row = {
      provider: 'strava',
      sessionId: 's',
      status: 'queued',
      snapshot: null,
      externalActivityId: null,
      syncedAt: new Date(),
      error: null,
    } as IntegrationExportRow;
    expect(mapExportRowToResult(row)).toMatchObject({ state: 'QUEUED', syncedAt: null, externalActivityUrl: null });
  });
});
