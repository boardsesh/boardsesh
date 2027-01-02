// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { act } from '@testing-library/react';
import {
  controllerMock,
  scenario,
  RESTART,
  nowIso,
  logClimb,
  pressed,
  advance,
  renderConnected,
} from './rogue-timer-provider-fixture';
import { RogueTimerCommand } from '@boardsesh/ble-protocol/rogue-timer';
import {
  armRestTimer,
  disarmRestTimer,
  getRestTimerState,
  noteRestTimerAutoAdvanceFired,
  noteRestTimerTick,
} from '../../lib/rest-timer-store';
import { noteSessionTimerTick } from '../../lib/session-timer/tick-events';

describe('RogueTimerProvider driven by the session timer', () => {
  it('restarts the stopwatch when a tick starts a rest: STOPWATCH, RESET, OK with gaps', async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      logClimb();
    });
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);
    await advance(180);
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH, RogueTimerCommand.RESET]);
    await advance(180);
    expect(pressed()).toEqual(RESTART);
  });

  it('never restarts the clock on connect, whatever the rest timer is doing', async () => {
    armRestTimer('afterTick', scenario.nowMs, null);
    noteRestTimerTick(nowIso(), 'afterTick', scenario.nowMs);
    await renderConnected();
    await advance(1000);
    expect(pressed()).toEqual([]);
  });

  it('restarts on an auto-advance', async () => {
    armRestTimer('afterTick', scenario.nowMs, null);
    noteRestTimerTick(nowIso(), 'afterTick', scenario.nowMs);
    await renderConnected();
    await advance(60_000);
    act(() => {
      noteRestTimerAutoAdvanceFired(getRestTimerState().cycleId, 'afterTick', scenario.nowMs, scenario.nowMs);
    });
    await advance(400);
    expect(pressed()).toEqual(RESTART);
  });

  it('a tick and an auto-advance 100 ms apart press one clean STOPWATCH, RESET, OK, never a second OK', async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      logClimb();
    });
    await advance(100);
    act(() => {
      noteRestTimerAutoAdvanceFired(getRestTimerState().cycleId, 'afterTick', scenario.nowMs, scenario.nowMs);
    });
    await advance(2000);
    expect(pressed()).toEqual(RESTART);
  });

  it("gaps a reset queued behind a restart from the restart's OK", async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      logClimb();
    });
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);
    // Switched off 100 ms into the restart: the reset waits its turn.
    await advance(100);
    act(() => {
      disarmRestTimer();
    });
    await advance(80);
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH, RogueTimerCommand.RESET]);
    await advance(180);
    expect(pressed()).toEqual(RESTART);
    // No RESET straight after OK: the HM-10 drops back-to-back frames.
    await advance(179);
    expect(pressed()).toEqual(RESTART);
    await advance(1);
    expect(pressed()).toEqual([...RESTART, RogueTimerCommand.RESET]);
  });

  it('gaps a restart queued behind a reset from the RESET', async () => {
    armRestTimer('afterTick', scenario.nowMs, null);
    await renderConnected();
    act(() => {
      disarmRestTimer();
    });
    // Let the RESET go out at this instant.
    await act(async () => {});
    expect(pressed()).toEqual([RogueTimerCommand.RESET]);
    await advance(10);
    // The rest timer is off, so a fresh tick restarts the clock, 180 ms after the RESET.
    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    expect(pressed()).toEqual([RogueTimerCommand.RESET]);
    await advance(169);
    expect(pressed()).toEqual([RogueTimerCommand.RESET]);
    await advance(1);
    expect(pressed()).toEqual([RogueTimerCommand.RESET, RogueTimerCommand.STOPWATCH]);
  });

  it('a double tick within 0.3 s still ends with the clock counting', async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      logClimb();
    });
    await advance(250);
    act(() => {
      logClimb();
    });
    await advance(2000);
    expect(pressed()).toEqual(RESTART);
  });

  it('two restarts far enough apart each get their own sequence', async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      logClimb();
    });
    await advance(5000);
    act(() => {
      logClimb();
    });
    await advance(1000);
    expect(pressed()).toEqual([...RESTART, ...RESTART]);
  });

  it('restarts when a fixed window is armed, then on each beat with no store write between them', async () => {
    scenario.mode = 'onTheMinute';
    await renderConnected();
    act(() => {
      armRestTimer('onTheMinute', scenario.nowMs, null);
    });
    await advance(59_000);
    expect(pressed()).toEqual(RESTART);
    // The wake lands just after the beat; React renders it as the act ends, and
    // the next presses follow 180 ms apart.
    await advance(1_500);
    await advance(400);
    expect(pressed()).toEqual([...RESTART, ...RESTART]);
    await advance(60_000);
    await advance(400);
    expect(pressed()).toEqual([...RESTART, ...RESTART, ...RESTART]);
  });

  it('resets the clock when the rest timer is switched off', async () => {
    armRestTimer('afterTick', scenario.nowMs, null);
    await renderConnected();
    act(() => {
      disarmRestTimer();
    });
    await advance(10);
    expect(pressed()).toEqual([RogueTimerCommand.RESET]);
  });

  it('with the rest timer off, a fresh tick restarts the clock and a backdated one does not', async () => {
    await renderConnected();
    act(() => {
      noteSessionTimerTick(new Date(scenario.nowMs - 120_000).toISOString(), scenario.nowMs);
    });
    await advance(1000);
    expect(pressed()).toEqual([]);

    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    await advance(1000);
    expect(pressed()).toEqual(RESTART);
  });

  it('with the rest timer on, the tick bus leaves the restart to the snapshot (one sequence, not two)', async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
    });
    // The tick saver's order: the session timer hears first, then the rest timer.
    act(() => {
      const climbedAt = nowIso();
      noteSessionTimerTick(climbedAt, scenario.nowMs);
      noteRestTimerTick(climbedAt, 'afterTick', scenario.nowMs);
    });
    await advance(2000);
    expect(pressed()).toEqual(RESTART);
  });

  it('a tick landing before React renders the arm reads the store, so the clock restarts once', async () => {
    await renderConnected();
    const climbedAt = nowIso();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      // The sink's last snapshot is still the one from before the arm: off.
      noteSessionTimerTick(climbedAt, scenario.nowMs);
    });
    await advance(1000);
    expect(pressed()).toEqual([]);
    // The rest timer hears of the tick a second later, past the window in which
    // a restart in flight would fold a second one into itself.
    act(() => {
      noteRestTimerTick(climbedAt, 'afterTick', scenario.nowMs);
    });
    await advance(1000);
    expect(pressed()).toEqual(RESTART);
  });

  it('a press that throws (the link going) does not stop the next command', async () => {
    await renderConnected();
    controllerMock.pressButton.mockRejectedValueOnce(new Error('Not connected to a Rogue timer'));
    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    await advance(1000);
    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    await advance(1000);
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH, ...RESTART]);
  });

  it('stops driving the clock once the board LED drops', async () => {
    const { rerender } = await renderConnected();
    scenario.boardConnected = false;
    rerender();
    await advance(10);
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
      noteRestTimerTick(nowIso(), 'afterTick', scenario.nowMs);
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    await advance(2000);
    expect(pressed()).toEqual([]);
  });
});

describe('RogueTimerProvider and ticks read back from the session', () => {
  it('a climb read back when the rest timer is switched on leaves the running clock alone', async () => {
    await renderConnected();
    // Rest timer off: the saved climb restarts the clock from the tick bus.
    const climbedAt = nowIso();
    act(() => {
      logClimb(climbedAt);
    });
    await advance(30_000);
    expect(pressed()).toEqual(RESTART);
    // 30 s on the climber switches the rest timer on, and the session sync reads that climb back.
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
    });
    act(() => {
      noteRestTimerTick(climbedAt, 'afterTick', scenario.nowMs);
    });
    await advance(2000);
    expect(pressed()).toEqual(RESTART);
  });

  it('a climb saved after switching the rest timer on restarts the clock once', async () => {
    await renderConnected();
    act(() => {
      armRestTimer('afterTick', scenario.nowMs, null);
    });
    await advance(30_000);
    act(() => {
      logClimb();
    });
    await advance(2000);
    expect(pressed()).toEqual(RESTART);
  });

  it('a tick restored on a cold start leaves the clock alone, even seconds old', async () => {
    armRestTimer('afterTick', scenario.nowMs, null);
    await renderConnected();
    act(() => {
      noteRestTimerTick(new Date(scenario.nowMs - 3000).toISOString(), 'afterTick', scenario.nowMs);
    });
    await advance(2000);
    expect(pressed()).toEqual([]);
  });
});
