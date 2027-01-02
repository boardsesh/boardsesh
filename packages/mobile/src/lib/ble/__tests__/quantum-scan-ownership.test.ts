import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimBleScan, currentBleScanOwner, noteBleScanStarted, releaseBleScan } from '../ble-scan-slot';
import { claimQuantumScan } from '../quantum-scan-ownership';

afterEach(() => {
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
});

const fakeManager = () => ({ stopDeviceScan: vi.fn() });

describe('claimQuantumScan', () => {
  it('ends a scan nobody asked for, and stops its own scan once', () => {
    const manager = fakeManager();
    const onPreempted = vi.fn();
    claimBleScan(Symbol('app-open'), { preemptible: true, background: true, onPreempted });
    const scan = claimQuantumScan(manager, vi.fn());
    expect(onPreempted).toHaveBeenCalledOnce();

    scan.stop();
    scan.stop();
    expect(manager.stopDeviceScan).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBeNull();
  });

  it('leaves the radio alone once another scan has it', () => {
    const manager = fakeManager();
    const scan = claimQuantumScan(manager, vi.fn());
    const androidConnect = Symbol('android-connect');
    noteBleScanStarted(androidConnect);
    scan.stop();
    expect(manager.stopDeviceScan).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBe(androidConnect);
  });

  it('hands over to a newer Quantum connect, whose scan the older one cannot stop', () => {
    const manager = fakeManager();
    const onSuperseded = vi.fn();
    const older = claimQuantumScan(manager, onSuperseded);
    const newer = claimQuantumScan(manager, vi.fn());
    expect(onSuperseded).toHaveBeenCalledOnce();
    expect(older.isCurrent()).toBe(false);
    older.stop();
    expect(manager.stopDeviceScan).not.toHaveBeenCalled();
    newer.stop();
    expect(manager.stopDeviceScan).toHaveBeenCalledOnce();
  });
});
