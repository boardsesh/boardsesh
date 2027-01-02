import { beforeEach, describe, expect, it } from 'vitest';
import { getCredentialGeneration, invalidateCredentialSnapshots } from '../../privacy/privacy-cache';
import type { QuickstartScanDevice } from '../quickstart-scan-device';
import {
  BOARD_SCAN_COOLDOWN_MS,
  isWithinBoardScanCooldown,
  lastBoardScanEndedAt,
  lastPickerScanEndedAt,
  noteAppOpenScanEnded,
  notePickerScanEnded,
  resetRecentBoardScansForTests,
  reusableAppOpenScan,
} from '../recent-board-scan';

const device: QuickstartScanDevice = {
  kind: 'serial',
  key: '751737',
  serial: '751737',
  boardType: 'kilter',
  deviceId: 'box',
  name: 'Kilter Board#751737@3',
  rssi: -60,
};

beforeEach(resetRecentBoardScansForTests);

describe('the cooldown the picker and the app-open scan share', () => {
  it('counts from the later of the two, and from the picker’s own for the picker', () => {
    expect(lastBoardScanEndedAt()).toBeNull();
    noteAppOpenScanEnded({ devices: [], startedAtMs: 0, endedAtMs: 15_000 }, getCredentialGeneration());
    expect(lastBoardScanEndedAt()).toBe(15_000);
    expect(lastPickerScanEndedAt()).toBeNull();
    notePickerScanEnded(40_000);
    expect(lastBoardScanEndedAt()).toBe(40_000);
    noteAppOpenScanEnded({ devices: [], startedAtMs: 60_000, endedAtMs: 75_000 }, getCredentialGeneration());
    expect(lastBoardScanEndedAt()).toBe(75_000);
    expect(lastPickerScanEndedAt()).toBe(40_000);
  });

  it('runs 30 seconds', () => {
    expect(isWithinBoardScanCooldown(null, 0)).toBe(false);
    expect(isWithinBoardScanCooldown(1_000, 1_000 + BOARD_SCAN_COOLDOWN_MS - 1)).toBe(true);
    expect(isWithinBoardScanCooldown(1_000, 1_000 + BOARD_SCAN_COOLDOWN_MS)).toBe(false);
  });
});

describe('reusableAppOpenScan', () => {
  const scan = { devices: [device], startedAtMs: 0, endedAtMs: 15_000 };

  it('hands over a scan that heard a board and listened properly, for 30 seconds', () => {
    noteAppOpenScanEnded(scan, getCredentialGeneration());
    expect(reusableAppOpenScan(44_999)).toBe(scan);
    expect(reusableAppOpenScan(45_000)).toBeNull();
  });

  it.each([
    ['heard nothing', { ...scan, devices: [] }],
    ['was cut short', { ...scan, endedAtMs: 4_999 }],
  ])('hands over nothing when the scan %s, so the picker scans by itself', (_name, endedScan) => {
    noteAppOpenScanEnded(endedScan, getCredentialGeneration());
    expect(reusableAppOpenScan(endedScan.endedAtMs + 1)).toBeNull();
  });

  it('hands over nothing to the next account, which still waits out the cooldown', () => {
    noteAppOpenScanEnded(scan, getCredentialGeneration());
    invalidateCredentialSnapshots();
    expect(reusableAppOpenScan(15_001)).toBeNull();
    expect(lastBoardScanEndedAt()).toBe(15_000);
  });

  it('keeps nothing of a scan that a sign-out overtook, and the cooldown still counts from its end', () => {
    const credential = getCredentialGeneration();
    invalidateCredentialSnapshots();
    noteAppOpenScanEnded(scan, credential);
    expect(reusableAppOpenScan(15_001)).toBeNull();
    expect(lastBoardScanEndedAt()).toBe(15_000);
  });

  it('hands over nothing before any scan', () => {
    expect(reusableAppOpenScan(0)).toBeNull();
  });
});
