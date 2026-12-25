// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { controllerMock, scenario, wrapper, nowIso, pressed, advance, deferred } from './rogue-timer-provider-fixture';
import { RogueTimerCommand } from '@boardsesh/ble-protocol/rogue-timer';
import { useRogueTimer } from '../rogue-timer-context';
import { noteSessionTimerTick } from '../../lib/session-timer/tick-events';

describe('RogueTimerProvider', () => {
  it('connects a guest using only the temporary name and forgets it on release', async () => {
    scenario.confirmedWallDeviceHold = true;
    scenario.temporaryName = 'Rogue Wall';
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(controllerMock.connectByName).toHaveBeenCalledWith('Rogue Wall');
    expect(scenario.timerName).toBeNull();
    scenario.confirmedWallDeviceHold = false;
    rerender();
    expect(controllerMock.disconnect).toHaveBeenCalled();
    scenario.boardConnected = true;
    rerender();
    expect(result.current.status).toBe('idle');
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);
  });

  it('does not connect while the board LED is disconnected (only the wall driver owns the timer)', async () => {
    scenario.timerName = 'Rogue Home Timer';
    scenario.boardConnected = false;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });

    expect(controllerMock.connectByName).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');

    // A tick while not driving the wall must not reach the timer.
    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    expect(controllerMock.pressButton).not.toHaveBeenCalled();
  });

  it('connects when the board LED is held and a timer is paired', async () => {
    scenario.timerName = 'Rogue Home Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });

    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(controllerMock.connectByName).toHaveBeenCalledWith('Rogue Home Timer');
    expect(result.current.isConnected).toBe(true);
  });

  it('disconnects the timer when the board LED drops', async () => {
    scenario.timerName = 'Rogue Home Timer';
    scenario.boardConnected = true;
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    scenario.boardConnected = false;
    rerender();
    await waitFor(() => expect(controllerMock.disconnect).toHaveBeenCalled());
    expect(result.current.status).toBe('idle');
  });

  it('connects after a confirmed virtual take and cancels pending keys when ownership is lost', async () => {
    scenario.timerName = 'Rogue Home Timer';
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    expect(controllerMock.connectByName).not.toHaveBeenCalled();

    scenario.confirmedWallDeviceHold = true;
    rerender();
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);

    scenario.confirmedWallDeviceHold = false;
    rerender();
    await advance(1000);
    expect(result.current.status).toBe('idle');
    expect(controllerMock.disconnect).toHaveBeenCalled();
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);

    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    await advance(1000);
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);
  });

  it('drops pending virtual key presses as soon as a board switch starts, before the next render', async () => {
    scenario.confirmedWallDeviceHold = true;
    scenario.timerName = 'Rogue Home Timer';
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    act(() => {
      noteSessionTimerTick(nowIso(), scenario.nowMs);
    });
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);

    scenario.selectionCurrent = false;
    await advance(1000);
    expect(pressed()).toEqual([RogueTimerCommand.STOPWATCH]);
  });

  it('reacts to an unsolicited timer drop instead of showing a stale "connected" badge', async () => {
    scenario.timerName = 'Rogue Home Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);

    // Simulate the peripheral dropping: the controller clears its refs and
    // invokes the disconnect callback the provider registered.
    await act(async () => {
      controllerMock.state.connected = false;
      controllerMock.state.disconnectCb?.();
    });

    // The provider clears status (no stale badge) and re-attempts a reconnect
    // while the board LED is still held.
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
  });

  it('recovers from a failed connect: error → LED off resets to idle → LED on reconnects', async () => {
    // First connect attempt fails.
    controllerMock.connectByName.mockRejectedValueOnce(new Error('timer powered off'));
    scenario.timerName = 'Rogue Home Timer';
    scenario.boardConnected = true;
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });

    await waitFor(() => expect(result.current.status).toBe('error'));

    // Turning off the board LED must clear the lingering error, not leave the
    // badge stuck on 'error'.
    scenario.boardConnected = false;
    rerender();
    await waitFor(() => expect(result.current.status).toBe('idle'));

    // Driving the wall again reconnects (the mock now resolves).
    scenario.boardConnected = true;
    rerender();
    await waitFor(() => expect(result.current.isConnected).toBe(true));
  });

  it('gives up after repeated flaps instead of reconnecting forever', async () => {
    scenario.timerName = 'Rogue Home Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    // MAX_RECONNECT_ATTEMPTS is 4: the first 4 drops each trigger a reconnect,
    // and each reconnect re-registers the disconnect callback.
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await act(async () => {
        controllerMock.state.connected = false;
        controllerMock.state.disconnectCb?.();
      });
      // initial connect (1) + `attempt` reconnects.
      await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(attempt + 1));
    }

    expect(controllerMock.connectByName).toHaveBeenCalledTimes(5);

    // The 5th drop exceeds the cap: give up (status 'error'), no more reconnects.
    await act(async () => {
      controllerMock.state.connected = false;
      controllerMock.state.disconnectCb?.();
    });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(5);
  });
});

describe('RogueTimerProvider runs one connect at a time', () => {
  /** connectByName calls that are still scanning or connecting, and the most at once. */
  function trackConnects() {
    const pending: Array<{ name: string; resolve: () => void; reject: () => void }> = [];
    let inFlight = 0;
    let mostAtOnce = 0;
    controllerMock.connectByName.mockImplementation(
      (name: string) =>
        new Promise((resolve, reject) => {
          inFlight += 1;
          mostAtOnce = Math.max(mostAtOnce, inFlight);
          pending.push({
            name,
            resolve: () => {
              inFlight -= 1;
              controllerMock.state.connected = true;
              resolve({ deviceId: 'timer-1', deviceName: name });
            },
            reject: () => {
              inFlight -= 1;
              reject(new Error(`No Rogue timer matching "${name}"`));
            },
          });
        }),
    );
    return { pending, mostAtOnce: () => mostAtOnce };
  }

  afterEach(() => {
    controllerMock.connectByName.mockImplementation(async (name: string) => {
      controllerMock.state.connected = true;
      return { deviceId: 'timer-1', deviceName: name };
    });
  });

  it('aborts the pending connect on release even after a pairing change cleared its target', async () => {
    const connects = trackConnects();
    scenario.timerName = 'Rogue Echo Old';
    scenario.confirmedWallDeviceHold = true;
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    scenario.timerName = 'Rogue Echo New';
    rerender();
    controllerMock.disconnect.mockClear();
    scenario.confirmedWallDeviceHold = false;
    rerender();

    expect(controllerMock.disconnect).toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
    await act(async () => connects.pending[0].reject());
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');
  });

  it('waits for the connect in flight when the paired timer changes, then connects the new one', async () => {
    const connects = trackConnects();
    scenario.timerName = 'Rogue Echo Old';
    scenario.boardConnected = true;
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connecting'));

    // A new timer is saved while the old one is still being looked for.
    scenario.timerName = 'Rogue Echo New';
    rerender();
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('connecting');

    expect(controllerMock.disconnect).toHaveBeenCalledTimes(1);
    // The cancelled scan must settle before the new one gets the slot.
    await act(async () => {
      connects.pending[0].reject();
    });
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
    expect(controllerMock.connectByName).toHaveBeenLastCalledWith('Rogue Echo New');

    await act(async () => {
      connects.pending[1].resolve();
    });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(connects.mostAtOnce()).toBe(1);
  });

  it('drops the old link when it lands after the switch, before connecting the new timer', async () => {
    const connects = trackConnects();
    scenario.timerName = 'Rogue Echo Old';
    scenario.boardConnected = true;
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connecting'));

    scenario.timerName = 'Rogue Echo New';
    rerender();
    await act(async () => {
      connects.pending[0].resolve();
    });
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
    // The cancelled old link went first, so it cannot tear down the new one.
    expect(controllerMock.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      controllerMock.connectByName.mock.invocationCallOrder[1],
    );

    await act(async () => {
      connects.pending[1].resolve();
    });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(connects.mostAtOnce()).toBe(1);
  });

  it('connects again when the climber switches back to the timer still being looked for', async () => {
    const connects = trackConnects();
    scenario.timerName = 'Rogue Echo Old';
    scenario.boardConnected = true;
    const { result, rerender } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connecting'));

    scenario.timerName = 'Rogue Echo New';
    rerender();
    scenario.timerName = 'Rogue Echo Old';
    rerender();
    await act(async () => {
      connects.pending[0].resolve();
    });
    // The first attempt was cancelled on the switch, so it can't count as the link.
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
    expect(controllerMock.connectByName).toHaveBeenLastCalledWith('Rogue Echo Old');

    await act(async () => {
      connects.pending[1].resolve();
    });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(connects.mostAtOnce()).toBe(1);
  });
});

describe('RogueTimerProvider pairing scans share the one scan slot', () => {
  it('starts at once when nothing else is scanning', () => {
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    const startScan = vi.fn(() => vi.fn());
    act(() => {
      result.current.schedulePairingScan(startScan);
    });
    expect(startScan).toHaveBeenCalledTimes(1);
  });

  it('waits for a reconnect in flight, which stops every scan when it settles', async () => {
    const pendingConnect = deferred<{ deviceId: string; deviceName: string }>();
    controllerMock.connectByName.mockImplementationOnce(() => pendingConnect.promise);
    scenario.timerName = 'Rogue Echo Gym Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connecting'));

    const startScan = vi.fn(() => vi.fn());
    act(() => {
      result.current.schedulePairingScan(startScan);
    });
    expect(startScan).not.toHaveBeenCalled();

    await act(async () => {
      pendingConnect.resolve({ deviceId: 'timer-1', deviceName: 'Rogue Echo Gym Timer' });
    });
    await waitFor(() => expect(startScan).toHaveBeenCalledTimes(1));
    expect(result.current.status).toBe('connected');
  });

  it('never starts a scan the climber already closed', async () => {
    const pendingConnect = deferred<{ deviceId: string; deviceName: string }>();
    controllerMock.connectByName.mockImplementationOnce(() => pendingConnect.promise);
    scenario.timerName = 'Rogue Echo Gym Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connecting'));

    const startScan = vi.fn(() => vi.fn());
    act(() => {
      const stop = result.current.schedulePairingScan(startScan);
      stop();
    });
    await act(async () => {
      pendingConnect.resolve({ deviceId: 'timer-1', deviceName: 'Rogue Echo Gym Timer' });
    });
    await waitFor(() => expect(result.current.status).toBe('connected'));
    expect(startScan).not.toHaveBeenCalled();
  });

  it('holds a reconnect back while a pairing scan runs, then reconnects when it stops', async () => {
    scenario.timerName = 'Rogue Echo Gym Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    const stopScan = vi.fn();
    let stopPairing: () => void = () => {};
    act(() => {
      stopPairing = result.current.schedulePairingScan(() => stopScan);
    });

    // The timer drops while the climber is pairing: no reconnect scan yet.
    await act(async () => {
      controllerMock.state.connected = false;
      controllerMock.state.disconnectCb?.();
    });
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);

    act(() => {
      stopPairing();
    });
    expect(stopScan).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
  });

  it('hands the slot back when the pairing scan stops by itself', async () => {
    scenario.timerName = 'Rogue Echo Gym Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    let releaseSlot: () => void = () => {};
    act(() => {
      result.current.schedulePairingScan((release) => {
        releaseSlot = release;
        return vi.fn();
      });
    });
    await act(async () => {
      controllerMock.state.connected = false;
      controllerMock.state.disconnectCb?.();
    });
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);

    act(() => {
      releaseSlot();
    });
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
  });

  it('keeps a live connection, and its drop listener, through a pairing sheet opening and closing', async () => {
    scenario.timerName = 'Rogue Echo Gym Timer';
    scenario.boardConnected = true;
    const { result } = renderHook(() => useRogueTimer(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('connected'));

    act(() => {
      result.current.schedulePairingScan(() => vi.fn())();
    });
    expect(controllerMock.connectByName).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('connected');

    await act(async () => {
      controllerMock.state.connected = false;
      controllerMock.state.disconnectCb?.();
    });
    await waitFor(() => expect(controllerMock.connectByName).toHaveBeenCalledTimes(2));
  });
});
