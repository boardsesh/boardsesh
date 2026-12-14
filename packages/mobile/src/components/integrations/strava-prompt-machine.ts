// The session summary's Strava offer as a pure state machine, plus the one
// mapping from server upload state to what the card and sheet say.
//
//   offer ──tap──► connecting
//   connecting ──cancelled──► offer
//   connecting ──error──► error ──tap──► connecting
//   connecting ──full──► full ──OK──► hidden     (no dismissal recorded)
//   connecting ──connected──► connected          (accept, upload, open the sheet)
//   offer/error ──statuses say connected──► connected   (an ambiguous redirect that landed)
//   offer/error ──Not now / Don't ask again──► hidden

import type { IntegrationExportResult } from '@boardsesh/shared-schema';
import type { StravaConnectResult } from '../../lib/integrations/strava';
import type { SessionUploadStatus } from './SessionShareCardSheetView';

export type StravaPromptPhase = 'offer' | 'connecting' | 'error' | 'full' | 'connected' | 'hidden';

export type StravaPromptEvent =
  | { type: 'connect' }
  | { type: 'result'; result: StravaConnectResult }
  | { type: 'dismiss' }
  | { type: 'acknowledgeFull' }
  /** The refetched statuses show an active connection after a cancel or error. */
  | { type: 'confirmedConnected' };

export function stravaPromptReducer(phase: StravaPromptPhase, event: StravaPromptEvent): StravaPromptPhase {
  switch (event.type) {
    case 'connect':
      return phase === 'offer' || phase === 'error' ? 'connecting' : phase;
    case 'result':
      if (phase !== 'connecting') {
        return phase;
      }
      if (event.result === 'cancelled') {
        return 'offer';
      }
      return event.result;
    case 'dismiss':
      return phase === 'offer' || phase === 'error' ? 'hidden' : phase;
    case 'acknowledgeFull':
      return phase === 'full' ? 'hidden' : phase;
    case 'confirmedConnected':
      return phase === 'offer' || phase === 'error' ? 'connected' : phase;
  }
}

/** The spots line shows only while it is a real, small number. */
export const SPOTS_LINE_MAX = 25;

export function shouldShowSpotsLine(remainingSlots: number | null | undefined): remainingSlots is number {
  return typeof remainingSlots === 'number' && remainingSlots >= 1 && remainingSlots <= SPOTS_LINE_MAX;
}

export type UploadStatusInput = {
  exported: Pick<IntegrationExportResult, 'state'> | null | undefined;
  /** Reading this session's export failed, so its state is unknown. */
  exportFailed: boolean;
  /** The manual upload request is in flight. */
  sending: boolean;
  /** The manual upload request itself failed. */
  requestFailed: boolean;
  /** The climber turned automatic upload off before the request went out. */
  skipped: boolean;
};

/**
 * What this session's Strava upload looks like right now. It says uploading
 * only while the request is out or the server has the export queued or
 * running; everything before that (unsaved ticks, offline, the connection not
 * active yet) reads as waiting.
 */
export function sessionUploadStatus({
  exported,
  exportFailed,
  sending,
  requestFailed,
  skipped,
}: UploadStatusInput): SessionUploadStatus {
  switch (exported?.state) {
    case 'SUCCEEDED':
      return 'done';
    case 'UNCERTAIN':
      return 'uncertain';
    case 'FAILED':
      return 'failed';
    case 'QUEUED':
    case 'UPLOADING':
      return 'uploading';
    default:
      break;
  }
  if (sending) {
    return 'uploading';
  }
  if (exportFailed || requestFailed) {
    return 'failed';
  }
  if (skipped) {
    return 'off';
  }
  return 'waiting';
}
