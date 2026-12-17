import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRestCadenceInput, SetSessionRestCadencePayload } from '@boardsesh/shared-schema/generated';
import { getEffectiveRestPacing, getOwnRestPacing } from '../../hooks/use-effective-rest-pacing';
import { getSetting, resetAllSettings, setSetting } from '../../settings';
import {
  handleCrewCadenceChange,
  resetCrewCadenceForTests,
  resetCrewCadenceLink,
  subscribeCrewCadenceSnapshots,
} from '../crew-rest-cadence';
import { createCrewRestPublisher } from '../crew-rest-publisher';
import type { SessionRestCadenceWire } from '../graphql/operations';
import { changePersonalRestTimer } from '../rest-timer-personal';
import {
  armRestTimer,
  bindRestTimerToSession,
  disarmRestTimer,
  getRestTimerState,
  noteRestTimerTick,
  resetRestTimer,
  resetRestTimerStoreForTests,
  subscribeLocalRestTimerActions,
  toggleRestTimer,
} from '../rest-timer-store';
import { resetServerClock } from '../server-clock';

const SESSION = 'session-1';
const NOW = Date.parse('2026-12-17T10:00:00Z');

function crewClock(anchor: number | null): SessionRestCadenceWire | null {
  if (anchor === null) {
    return null;
  }
  return {
    setByParticipantId: 'other',
    mode: 'onTheMinute',
    targetSeconds: 180,
    source: 'settings',
    autoAdvance: true,
    advanceOn: 'deadline',
    anchorAt: String(anchor),
    pausedElapsedSeconds: 0,
    isRunning: true,
  };
}

function receive(revision: number, anchor: number | null, isSnapshot = false) {
  return handleCrewCadenceChange(
    {
      revision,
      serverNow: String(NOW),
      action: null,
      isSnapshot,
      restCadence: crewClock(anchor),
    },
    { sessionId: SESSION, ownParticipantId: 'me', receivedAtMs: NOW },
  );
}

const send = vi.fn<(input: SessionRestCadenceInput) => Promise<SetSessionRestCadencePayload | null>>();
let publisher: ReturnType<typeof createCrewRestPublisher>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetAllSettings();
  resetRestTimerStoreForTests();
  resetCrewCadenceForTests();
  resetServerClock();
  send.mockReset().mockResolvedValue(null);
  setSetting('restTimerTargetSeconds', 90);
  setSetting('restTimerMode', 'onTheMinute');
  setSetting('restTimerAutoAdvance', true);
  publisher = createCrewRestPublisher({
    sessionId: SESSION,
    send,
    getOwnParticipantId: () => 'me',
    getState: getRestTimerState,
    getOwnPacing: getOwnRestPacing,
    nowMs: Date.now,
    report: vi.fn(),
  });
  subscribeLocalRestTimerActions(publisher.handleLocalAction);
  subscribeCrewCadenceSnapshots(publisher.handleSnapshot);
});

afterEach(() => {
  publisher.dispose();
  vi.useRealTimers();
  resetAllSettings();
});

describe('Only my climbs', () => {
  it('leaves the crew running, counts only personal attempts and sends, then rejoins the latest beat', () => {
    expect(getSetting('restTimerPersonal')).toBe(false);
    expect(receive(1, NOW - 5000, true)).toBe('adopted');
    changePersonalRestTimer(true, SESSION);
    expect(getRestTimerState()).toMatchObject({ armed: true, crew: null, anchorMs: null });
    expect(getEffectiveRestPacing()).toMatchObject({ mode: 'afterTick', targetSeconds: 90, autoAdvance: false });

    for (const [index, status] of (['attempt', 'send', 'flash'] as const).entries()) {
      const climbedAt = NOW + index * 1000;
      noteRestTimerTick(new Date(climbedAt).toISOString(), getEffectiveRestPacing().mode, climbedAt, {
        status,
        queueItemUuid: 'current',
      });
      expect(receive(2 + index, climbedAt + 500)).toBe('ignored');
      expect(getRestTimerState()).toMatchObject({ anchorMs: climbedAt, lastTick: { status }, crew: null });
    }
    expect(receive(2, NOW)).toBe('stale');
    changePersonalRestTimer(false, SESSION);
    expect(getRestTimerState()).toMatchObject({ anchorMs: NOW + 2500, crew: { revision: 4 }, lastTick: null });
    expect(getEffectiveRestPacing()).toMatchObject({ mode: 'onTheMinute', targetSeconds: 180, source: 'crew' });
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps manual actions, settings, binding and turning off local across a reconnect', async () => {
    changePersonalRestTimer(true, null);
    armRestTimer('afterTick', NOW, null);
    receive(0, null, true);
    bindRestTimerToSession(SESSION);
    publisher.noteSettingsEdited();
    toggleRestTimer(NOW);
    expect(getRestTimerState()).toMatchObject({ isRunning: true, anchorMs: NOW, lastTick: null });
    toggleRestTimer(NOW + 7000);
    receive(1, NOW + 8000, true);
    expect(getRestTimerState()).toMatchObject({ isRunning: false, pausedElapsedSeconds: 7, crew: null });
    toggleRestTimer(NOW + 12000);
    expect(getRestTimerState().anchorMs).toBe(NOW + 5000);
    resetRestTimer(NOW + 15000);
    receive(2, null);
    expect(getRestTimerState().anchorMs).toBe(NOW + 15000);
    await vi.advanceTimersByTimeAsync(1000);
    disarmRestTimer();
    receive(3, NOW, true);
    expect(getRestTimerState().armed).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the climber’s own last log while offline, without borrowing the crew’s newer rest', () => {
    receive(1, NOW - 60_000, true);
    const ownLog = new Date(NOW - 30_000).toISOString();
    noteRestTimerTick(ownLog, 'onTheMinute', NOW, { status: 'send', queueItemUuid: 'current' });
    receive(2, NOW - 1000);
    changePersonalRestTimer(true, SESSION);
    expect(getRestTimerState()).toMatchObject({
      anchorMs: NOW - 30_000,
      lastTickAt: ownLog,
      lastTick: null,
      crew: null,
    });
  });

  it('waits for an unknown crew clock before publishing on rejoin', () => {
    changePersonalRestTimer(true, SESSION);
    armRestTimer('afterTick', NOW, SESSION);
    changePersonalRestTimer(false, SESSION);
    expect(send).not.toHaveBeenCalled();
    receive(5, NOW - 10_000, true);
    expect(getRestTimerState().anchorMs).toBe(NOW - 10_000);
    expect(send).not.toHaveBeenCalled();
  });

  it('starts a new shared clock if the crew turned theirs off after the initial seed', () => {
    receive(1, NOW, true);
    changePersonalRestTimer(true, SESSION);
    receive(2, null);
    expect(send).not.toHaveBeenCalled();
    changePersonalRestTimer(false, SESSION);
    expect(send.mock.calls.map(([input]) => input.action)).toEqual(['ARM']);
    expect(getRestTimerState()).toMatchObject({ armed: true, armedForSessionId: SESSION });
  });

  it('waits for a fresh send after Pause, Reset and Start', () => {
    changePersonalRestTimer(true, null);
    armRestTimer('afterTick', NOW, null);
    const climbedAt = new Date(NOW).toISOString();
    noteRestTimerTick(climbedAt, 'afterTick', NOW, { status: 'send', queueItemUuid: 'current' });
    toggleRestTimer(NOW + 1000);
    resetRestTimer(NOW + 2000);
    toggleRestTimer(NOW + 3000);
    expect(getRestTimerState()).toMatchObject({
      lastTick: null,
      lastTickAt: climbedAt,
      anchorMs: NOW + 3000,
      isRunning: true,
    });
  });

  it('remembers the preference after a cold start and never imports a different session’s clock', () => {
    changePersonalRestTimer(true, SESSION);
    resetRestTimerStoreForTests();
    receive(1, NOW, true);
    expect(getRestTimerState().armed).toBe(false);
    resetCrewCadenceLink();
    changePersonalRestTimer(false, 'another-session');
    expect(getRestTimerState().crew).toBeNull();
    expect(getSetting('restTimerMode')).toBe('onTheMinute');
    expect(getSetting('restTimerAutoAdvance')).toBe(true);
  });

  it('drops pending shared controls and a debounced edit when switching to personal', async () => {
    const pending = Promise.withResolvers<SetSessionRestCadencePayload | null>();
    send.mockReturnValueOnce(pending.promise);
    armRestTimer('onTheMinute', NOW, SESSION);
    toggleRestTimer(NOW + 1000);
    publisher.noteSettingsEdited();
    changePersonalRestTimer(true, SESSION);
    pending.resolve(null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send.mock.calls.map(([input]) => input.action)).toEqual(['ARM']);
  });

  it('uses the shared reset to start without a tick when sharing is on', async () => {
    armRestTimer('afterTick', NOW, SESSION);
    toggleRestTimer(NOW + 1000);
    await vi.advanceTimersByTimeAsync(1);
    expect(send.mock.calls.map(([input]) => input.action)).toEqual(['ARM', 'RESET']);
    expect(send.mock.calls[1]?.[0]).toEqual({ action: 'RESET', isRunning: true });
    expect(getRestTimerState().lastTick).toBeNull();
  });
});
