import { describe, expect, it } from 'vitest';
import type { MoonBoardImportState } from '../moonboard-import-api';

import { moonBoardLogbookImportEntryCopy } from '../moonboard-import-flow';

function status(linked: boolean, state: MoonBoardImportState | null) {
  return {
    linked,
    importOpen: true,
    import:
      state === null
        ? null
        : {
            requestId: 'request-1',
            status: state,
            requestedAt: '2026-12-01T10:00:00.000Z',
            completedAt: null,
            reason: null,
          },
  };
}

describe('moonBoardLogbookImportEntryCopy', () => {
  it('offers to bring the logbook over before anything is linked', () => {
    expect(moonBoardLogbookImportEntryCopy(undefined)).toEqual({ pill: null, button: 'start' });
    expect(moonBoardLogbookImportEntryCopy(status(false, null))).toEqual({ pill: null, button: 'start' });
  });

  it('offers the copy once linked, and again after a stopped try', () => {
    expect(moonBoardLogbookImportEntryCopy(status(true, null))).toEqual({
      pill: { key: 'connected', tone: 'positive' },
      button: 'request',
    });
    expect(moonBoardLogbookImportEntryCopy(status(true, 'needs-attention'))).toEqual({
      pill: { key: 'stopped', tone: 'warning' },
      button: 'request',
    });
  });

  it('shows progress while a copy is under way', () => {
    for (const state of ['pending', 'running', 'retryable'] as const) {
      expect(moonBoardLogbookImportEntryCopy(status(true, state))).toEqual({
        pill: { key: 'copying', tone: 'neutral' },
        button: 'progress',
      });
    }
  });

  it('marks a finished copy and opens the link, whether or not the login is still saved', () => {
    // The server deletes the saved login once the copy finishes, so `linked` reads false then.
    for (const linked of [true, false]) {
      expect(moonBoardLogbookImportEntryCopy(status(linked, 'complete'))).toEqual({
        pill: { key: 'copied', tone: 'positive' },
        button: 'manage',
      });
    }
  });
});
