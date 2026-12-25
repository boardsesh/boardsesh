import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROGUE_TIMER_CHARACTERISTIC_UUID, RogueTimerCommand } from '@boardsesh/ble-protocol/rogue-timer';
import { claimBleScan, currentBleScanOwner, releaseBleScan } from '../ble-scan-slot';
import { RogueTimerController } from '../rogue-timer-ble';

const ble = vi.hoisted(() => ({
  permission: vi.fn(),
  powered: vi.fn(),
  startDeviceScan: vi.fn(),
  stopDeviceScan: vi.fn(),
  connectToDevice: vi.fn(),
  cancelDeviceConnection: vi.fn(),
  onDeviceDisconnected: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../ble-manager', () => ({ getBleManager: () => ble }));
vi.mock('../use-ble-permissions', () => ({ requestBleRuntimePermissions: ble.permission }));
vi.mock('../availability', () => ({ waitForBlePoweredOn: ble.powered }));

const timerName = 'Rogue Timer';
const deviceId = 'timer-1';
function advertise(name: string) {
  ble.startDeviceScan.mockImplementationOnce((_services, _options, listener) => {
    listener(null, { id: deviceId, name });
  });
}

function timerDevice() {
  const characteristic = {
    uuid: ROGUE_TIMER_CHARACTERISTIC_UUID,
    writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
    writeWithResponse: vi.fn().mockResolvedValue(undefined),
  };
  const discover = vi.fn();
  const device = {
    id: deviceId,
    name: timerName,
    requestMTU: vi.fn().mockResolvedValue(undefined),
    requestConnectionPriority: vi.fn().mockResolvedValue(undefined),
    discoverAllServicesAndCharacteristics: discover,
    characteristicsForService: vi.fn().mockResolvedValue([characteristic]),
  };
  discover.mockResolvedValue(device);
  return { device, characteristic };
}

beforeEach(() => {
  vi.useFakeTimers();
  ble.permission.mockResolvedValue(true);
  ble.powered.mockResolvedValue(true);
  ble.cancelDeviceConnection.mockResolvedValue(undefined);
  ble.onDeviceDisconnected.mockReturnValue({ remove: vi.fn() });
});

afterEach(() => {
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('Rogue timer connection ownership', () => {
  it.each(['permission', 'powered'] as const)('never scans after release while waiting for %s', async (gate) => {
    const prompt = Promise.withResolvers<boolean>();
    ble[gate].mockReturnValueOnce(prompt.promise);
    advertise(timerName);
    const timer = new RogueTimerController();
    const result = timer.connectByName(timerName).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(ble[gate]).toHaveBeenCalledOnce();
    await timer.disconnect();
    expect(await result).toBeInstanceOf(Error);
    prompt.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(ble.startDeviceScan).not.toHaveBeenCalled();
    expect(ble.connectToDevice).not.toHaveBeenCalled();
  });

  it('cancels the partial-match timeout and leaves the next scan alone', async () => {
    advertise('Rogue Timer North');
    const timer = new RogueTimerController();
    const result = timer.connectByName(timerName).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(ble.startDeviceScan).toHaveBeenCalledOnce();
    await timer.disconnect();
    expect(ble.stopDeviceScan).toHaveBeenCalledOnce();
    const next = Symbol('wall');
    expect(claimBleScan(next)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_001);
    expect(ble.connectToDevice).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBe(next);
    expect(ble.stopDeviceScan).toHaveBeenCalledOnce();
    expect(await result).toBeInstanceOf(Error);
  });

  it('cancels a pending native connection and releases a late link without using it', async () => {
    const { device } = timerDevice();
    const connecting = Promise.withResolvers<typeof device>();
    ble.connectToDevice.mockReturnValueOnce(connecting.promise);
    advertise(timerName);
    const timer = new RogueTimerController();
    const result = timer.connectByName(timerName).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(ble.connectToDevice).toHaveBeenCalledWith(deviceId);
    await timer.disconnect();
    expect(ble.cancelDeviceConnection).toHaveBeenCalledWith(deviceId);
    expect(await result).toBeInstanceOf(Error);
    connecting.resolve(device);
    await vi.advanceTimersByTimeAsync(12_001);
    expect(ble.cancelDeviceConnection).toHaveBeenCalledTimes(2);
    expect(device.requestMTU).not.toHaveBeenCalled();
    expect(timer.isConnected()).toBe(false);
  });

  it.each(['connect', 'discover'])('a stale %s cannot disturb a new link to the same timer', async (stage) => {
    const previous = timerDevice();
    const current = timerDevice();
    const late = Promise.withResolvers<typeof previous.device>();
    if (stage === 'connect') {
      ble.connectToDevice.mockReturnValueOnce(late.promise);
    } else {
      ble.connectToDevice.mockResolvedValueOnce(previous.device);
      previous.device.discoverAllServicesAndCharacteristics.mockReturnValueOnce(late.promise);
    }
    const timer = new RogueTimerController();
    const result = timer.connectById(deviceId).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(250);
    if (stage === 'discover') {
      expect(previous.device.discoverAllServicesAndCharacteristics).toHaveBeenCalledOnce();
    }
    await timer.disconnect();
    expect(ble.cancelDeviceConnection).toHaveBeenCalledWith(deviceId);
    expect(await result).toBeInstanceOf(Error);

    ble.connectToDevice.mockResolvedValueOnce(current.device);
    const replacement = timer.connectById(deviceId);
    await vi.advanceTimersByTimeAsync(250);
    await replacement;
    late.resolve(previous.device);
    await vi.advanceTimersByTimeAsync(12_001);
    expect(ble.cancelDeviceConnection).toHaveBeenCalledOnce();
    expect(previous.device.characteristicsForService).not.toHaveBeenCalled();
    await timer.pressButton(RogueTimerCommand.RESET);
    expect(current.characteristic.writeWithoutResponse).toHaveBeenCalledOnce();
    await timer.disconnect();
  });

  it('releases the scan slot on native scan failure even when stopping also fails', async () => {
    ble.startDeviceScan.mockRejectedValueOnce(new Error('Scan failed'));
    ble.stopDeviceScan.mockRejectedValueOnce(new Error('Already stopped'));
    const timer = new RogueTimerController();
    await expect(timer.connectByName(timerName)).rejects.toThrow('Scan failed');
    expect(ble.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out promptly but waits for native cleanup before connecting again', async () => {
    const { device } = timerDevice();
    const cancelling = Promise.withResolvers<void>();
    ble.connectToDevice.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(device);
    ble.cancelDeviceConnection.mockReturnValueOnce(cancelling.promise);
    const timer = new RogueTimerController();
    const result = timer.connectById(deviceId).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(12_001);
    expect(await result).toBeInstanceOf(Error);
    expect(ble.cancelDeviceConnection).toHaveBeenCalledOnce();
    const replacement = timer.connectById(deviceId);
    await vi.advanceTimersByTimeAsync(250);
    expect(ble.connectToDevice).toHaveBeenCalledOnce();
    cancelling.resolve();
    await vi.advanceTimersByTimeAsync(250);
    await expect(replacement).resolves.toMatchObject({ deviceId });
    await timer.disconnect();
  });

  it('ignores late disconnect callbacks and never retries a write on the old link', async () => {
    const previous = timerDevice();
    const current = timerDevice();
    const writing = Promise.withResolvers<void>();
    previous.characteristic.writeWithoutResponse.mockReturnValueOnce(writing.promise);
    ble.connectToDevice.mockResolvedValueOnce(previous.device).mockResolvedValueOnce(current.device);
    advertise('Rogue Timer North');
    const timer = new RogueTimerController();
    const first = timer.connectByName(timerName);
    await vi.advanceTimersByTimeAsync(10_250);
    await first;
    const dropped = vi.fn();
    const unsubscribe = timer.onDisconnect(dropped);
    const oldListeners = ble.onDeviceDisconnected.mock.calls.map(([, listener]) => listener);
    const press = timer.pressButton(RogueTimerCommand.RESET);
    unsubscribe();
    const replacement = timer.connectById(deviceId);
    await vi.advanceTimersByTimeAsync(250);
    await replacement;
    for (const listener of oldListeners) {
      listener();
    }
    writing.reject(new Error('Old link lost'));
    await expect(press).rejects.toThrow('Old link lost');
    expect(previous.characteristic.writeWithResponse).not.toHaveBeenCalled();
    expect(dropped).not.toHaveBeenCalled();
    expect(timer.isConnected()).toBe(true);
    await timer.disconnect();
  });
});
