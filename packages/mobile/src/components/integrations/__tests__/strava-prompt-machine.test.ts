import { describe, expect, it } from 'vitest';
import {
  sessionUploadStatus,
  shouldShowSpotsLine,
  stravaPromptReducer,
  type StravaPromptPhase,
} from '../strava-prompt-machine';

describe('stravaPromptReducer', () => {
  it('starts connecting from the offer and from an error', () => {
    expect(stravaPromptReducer('offer', { type: 'connect' })).toBe('connecting');
    expect(stravaPromptReducer('error', { type: 'connect' })).toBe('connecting');
  });

  it('ignores a second tap while connecting', () => {
    expect(stravaPromptReducer('connecting', { type: 'connect' })).toBe('connecting');
  });

  it('maps each connect result', () => {
    expect(stravaPromptReducer('connecting', { type: 'result', result: 'connected' })).toBe('connected');
    expect(stravaPromptReducer('connecting', { type: 'result', result: 'cancelled' })).toBe('offer');
    expect(stravaPromptReducer('connecting', { type: 'result', result: 'error' })).toBe('error');
    expect(stravaPromptReducer('connecting', { type: 'result', result: 'full' })).toBe('full');
  });

  it('drops a result that arrives outside a connect', () => {
    for (const phase of ['offer', 'error', 'full', 'connected', 'hidden'] as StravaPromptPhase[]) {
      expect(stravaPromptReducer(phase, { type: 'result', result: 'connected' })).toBe(phase);
    }
  });

  it('hides on Not now or Don’t ask again from the offer or an error, never mid-connect', () => {
    expect(stravaPromptReducer('offer', { type: 'dismiss' })).toBe('hidden');
    expect(stravaPromptReducer('error', { type: 'dismiss' })).toBe('hidden');
    expect(stravaPromptReducer('connecting', { type: 'dismiss' })).toBe('connecting');
    expect(stravaPromptReducer('connected', { type: 'dismiss' })).toBe('connected');
  });

  it('closes the full card on OK', () => {
    expect(stravaPromptReducer('full', { type: 'acknowledgeFull' })).toBe('hidden');
    expect(stravaPromptReducer('offer', { type: 'acknowledgeFull' })).toBe('offer');
  });
});

describe('shouldShowSpotsLine', () => {
  it('shows 1 to 25 spots', () => {
    expect(shouldShowSpotsLine(1)).toBe(true);
    expect(shouldShowSpotsLine(10)).toBe(true);
    expect(shouldShowSpotsLine(25)).toBe(true);
  });

  it('hides unknown, none and plenty', () => {
    expect(shouldShowSpotsLine(null)).toBe(false);
    expect(shouldShowSpotsLine(undefined)).toBe(false);
    expect(shouldShowSpotsLine(0)).toBe(false);
    expect(shouldShowSpotsLine(26)).toBe(false);
  });
});

describe('sessionUploadStatus', () => {
  const base = { exported: null, sending: false, requestFailed: false, ready: true };

  it('follows the server export first', () => {
    expect(sessionUploadStatus({ ...base, exported: { state: 'SUCCEEDED' } })).toBe('done');
    expect(sessionUploadStatus({ ...base, exported: { state: 'UNCERTAIN' } })).toBe('uncertain');
    expect(sessionUploadStatus({ ...base, exported: { state: 'FAILED' } })).toBe('failed');
    expect(sessionUploadStatus({ ...base, exported: { state: 'QUEUED' } })).toBe('uploading');
    expect(sessionUploadStatus({ ...base, exported: { state: 'UPLOADING' } })).toBe('uploading');
  });

  it('waits for sync while the session is not ready', () => {
    expect(sessionUploadStatus({ ...base, ready: false })).toBe('waiting');
  });

  it('reports a failed upload request', () => {
    expect(sessionUploadStatus({ ...base, requestFailed: true })).toBe('failed');
  });

  it('reads as uploading while the request is out or about to go', () => {
    expect(sessionUploadStatus({ ...base, sending: true })).toBe('uploading');
    expect(sessionUploadStatus(base)).toBe('uploading');
  });
});
