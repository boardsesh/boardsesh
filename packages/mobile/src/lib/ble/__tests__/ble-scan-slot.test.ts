import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  claimBleScan,
  currentBleScanOwner,
  noteBleScanStarted,
  noteNativeBleScanStarted,
  releaseBleScan,
} from '../ble-scan-slot';
afterEach(() => {
  const owner = currentBleScanOwner();
  if (owner) {
    releaseBleScan(owner);
  }
});
describe('shared BLE scan ownership', () => {
  it('refuses a second claimant and only releases the current scan', () => {
    const timer = Symbol('timer');
    const wall = Symbol('wall');
    expect(claimBleScan(timer)).toBe(true);
    expect(claimBleScan(wall)).toBe(false);
    expect(releaseBleScan(wall)).toBe(false);
    expect(currentBleScanOwner()).toBe(timer);
    expect(releaseBleScan(timer)).toBe(true);
    expect(claimBleScan(wall)).toBe(true);
  });
  it('late cleanup from a completed timer connect cannot stop a newer scan', () => {
    const timer = Symbol('timer');
    const wall = Symbol('wall');
    claimBleScan(timer);
    expect(releaseBleScan(timer)).toBe(true);
    claimBleScan(wall);
    expect(releaseBleScan(timer)).toBe(false);
    expect(currentBleScanOwner()).toBe(wall);
  });
  it('foreground board picker replacement owns cleanup even when an old timeout fires', () => {
    const wall = Symbol('wall');
    const picker = Symbol('picker');
    claimBleScan(wall);
    noteBleScanStarted(picker);
    expect(releaseBleScan(wall)).toBe(false);
    expect(currentBleScanOwner()).toBe(picker);
  });
});

// The board picker's in-range slot scans without being asked, so its claim
// gives way to every other scan instead of making it fail as busy.
describe('a pre-emptible scan claim', () => {
  it('hands the slot to a plain claim, telling the old owner while the new one already holds it', () => {
    const picker = Symbol('picker');
    const restTimer = Symbol('rest-timer');
    const ownerWhenTold: Array<symbol | null> = [];
    const onPreempted = vi.fn(() => ownerWhenTold.push(currentBleScanOwner()));
    expect(claimBleScan(picker, { preemptible: true, onPreempted })).toBe(true);

    expect(claimBleScan(restTimer)).toBe(true);

    expect(onPreempted).toHaveBeenCalledOnce();
    expect(ownerWhenTold).toEqual([restTimer]);
    expect(currentBleScanOwner()).toBe(restTimer);
    // The picker's own late cleanup cannot stop the rest timer's scan.
    expect(releaseBleScan(picker)).toBe(false);
    expect(currentBleScanOwner()).toBe(restTimer);
  });

  it('hands the slot to a scan that takes it unconditionally (the sheet, an Android connect)', () => {
    const onPreempted = vi.fn();
    claimBleScan(Symbol('picker'), { preemptible: true, onPreempted });
    const connect = Symbol('connect');
    noteBleScanStarted(connect);
    expect(onPreempted).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBe(connect);
  });

  it('never takes a slot someone holds, and two pre-emptible scans never take it from each other', () => {
    const restTimer = Symbol('rest-timer');
    claimBleScan(restTimer);
    expect(claimBleScan(Symbol('picker'), { preemptible: true, onPreempted: vi.fn() })).toBe(false);
    expect(currentBleScanOwner()).toBe(restTimer);
    releaseBleScan(restTimer);

    const firstPicker = Symbol('first-picker');
    const firstPreempted = vi.fn();
    claimBleScan(firstPicker, { preemptible: true, onPreempted: firstPreempted });
    expect(claimBleScan(Symbol('second-picker'), { preemptible: true, onPreempted: vi.fn() })).toBe(false);
    expect(firstPreempted).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBe(firstPicker);
  });

  it('tells nobody once the pre-emptible scan let go, or when it claims again itself', () => {
    const picker = Symbol('picker');
    const onPreempted = vi.fn();
    claimBleScan(picker, { preemptible: true, onPreempted });
    expect(claimBleScan(picker, { preemptible: true, onPreempted })).toBe(true);
    releaseBleScan(picker);
    claimBleScan(Symbol('wled'));
    expect(onPreempted).not.toHaveBeenCalled();
  });

  it('still hands over when the old owner throws', () => {
    claimBleScan(Symbol('picker'), {
      preemptible: true,
      onPreempted: () => {
        throw new Error('cleanup failed');
      },
    });
    const recon = Symbol('recon');
    expect(claimBleScan(recon)).toBe(true);
    expect(currentBleScanOwner()).toBe(recon);
  });

  it('is plain again once a plain claim holds it: the next claimant is refused', () => {
    claimBleScan(Symbol('picker'), { preemptible: true, onPreempted: vi.fn() });
    claimBleScan(Symbol('rest-timer'));
    expect(claimBleScan(Symbol('wled'))).toBe(false);
  });
});

describe('the scan on app open (background)', () => {
  const claimInBackground = (onPreempted = vi.fn()) => {
    const token = Symbol('app-open');
    return {
      token,
      onPreempted,
      claimed: claimBleScan(token, { preemptible: true, background: true, onPreempted }),
    };
  };

  it('gives way to the picker, which never gives way to it', () => {
    const appOpen = claimInBackground();
    expect(appOpen.claimed).toBe(true);
    const picker = Symbol('picker');
    const pickerPreempted = vi.fn();
    expect(claimBleScan(picker, { preemptible: true, onPreempted: pickerPreempted })).toBe(true);
    expect(appOpen.onPreempted).toHaveBeenCalledOnce();
    expect(currentBleScanOwner()).toBe(picker);

    expect(claimInBackground().claimed).toBe(false);
    expect(pickerPreempted).not.toHaveBeenCalled();
    expect(currentBleScanOwner()).toBe(picker);
  });

  it('never takes the slot from a scan the climber asked for, or from another app-open scan', () => {
    const restTimer = Symbol('rest-timer');
    claimBleScan(restTimer);
    expect(claimInBackground().claimed).toBe(false);
    releaseBleScan(restTimer);

    const first = claimInBackground();
    expect(claimInBackground().claimed).toBe(false);
    expect(first.onPreempted).not.toHaveBeenCalled();
  });
});

describe('noteNativeBleScanStarted (the iOS native connect)', () => {
  it('ends a scan nobody asked for and keeps others out until it is released', () => {
    const onPreempted = vi.fn();
    claimBleScan(Symbol('app-open'), { preemptible: true, background: true, onPreempted });
    const connect = Symbol('native-connect');
    noteNativeBleScanStarted(connect);
    expect(onPreempted).toHaveBeenCalledOnce();
    expect(claimBleScan(Symbol('picker'), { preemptible: true, onPreempted: vi.fn() })).toBe(false);
    expect(releaseBleScan(connect)).toBe(true);
    expect(claimBleScan(Symbol('picker'), { preemptible: true, onPreempted: vi.fn() })).toBe(true);
  });

  it('leaves the slot with the rest timer, which must still be able to stop its own scan', () => {
    const restTimer = Symbol('rest-timer');
    claimBleScan(restTimer);
    const connect = Symbol('native-connect');
    noteNativeBleScanStarted(connect);
    expect(currentBleScanOwner()).toBe(restTimer);
    expect(releaseBleScan(connect)).toBe(false);
    expect(releaseBleScan(restTimer)).toBe(true);
  });

  it('never makes the rest timer fail as busy', () => {
    noteNativeBleScanStarted(Symbol('native-connect'));
    expect(claimBleScan(Symbol('rest-timer'))).toBe(true);
  });
});
