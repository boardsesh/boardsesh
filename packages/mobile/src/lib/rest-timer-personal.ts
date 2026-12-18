// Switching clocks is local. In particular, leaving a shared clock must never
// send DISARM to the crew, or let their last tick stand in for the climber's.
import { getSetting, setSetting } from '../settings';
import { nowMs } from './clock';
import { rejoinCrewRestClock } from './crew-rest-cadence';
import {
  armRestTimer,
  bindRestTimerToSession,
  disarmRestTimer,
  getRestTimerState,
  noteRestTimerTick,
} from './rest-timer-store';
import { localToServerMs } from './server-clock';

export function changePersonalRestTimer(personal: boolean, sessionId: string | null): void {
  if (personal === getSetting('restTimerPersonal')) {
    return;
  }
  const { armed, armedForSessionId, crew, stagePacing, lastTickAt } = getRestTimerState();
  const active = armed && (armedForSessionId === null || armedForSessionId === sessionId);
  const now = nowMs();
  if (personal) {
    // Gate the publisher before re-arming. Keep the saved cadence and advance
    // choice intact for the next shared timer.
    setSetting('restTimerPersonal', true);
    if (active) {
      const mode = stagePacing?.mode ?? 'afterTick';
      armRestTimer(mode, now, sessionId);
      // Crew updates replace the anchor and tick eligibility, never this
      // phone's own log time. Keep that rest even if the logbook is offline.
      if (lastTickAt && !stagePacing) {
        noteRestTimerTick(lastTickAt, mode, now);
      }
    } else if (crew !== null) {
      disarmRestTimer();
    }
    return;
  }

  // Discard personal timing and tick eligibility while publishing is still off.
  if (active) {
    disarmRestTimer();
  }
  setSetting('restTimerPersonal', false);
  const crewStatus = sessionId ? rejoinCrewRestClock(sessionId, localToServerMs(now)) : 'off';
  if (!active || crewStatus === 'joined') {
    return;
  }
  const mode = stagePacing?.mode ?? getSetting('restTimerMode');
  if (crewStatus === 'off') {
    armRestTimer(mode, now, sessionId);
    return;
  }
  // Bind like a pre-session arm. If the first seed hasn't arrived yet, the
  // publisher waits for it instead of replacing an unseen clock with ARM.
  armRestTimer(mode, now, null);
  if (sessionId) {
    bindRestTimerToSession(sessionId);
  }
}
