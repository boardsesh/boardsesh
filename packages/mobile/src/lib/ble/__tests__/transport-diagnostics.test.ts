import { describe, it, expect } from 'vitest';
import type { BleWriteDiagnostics } from '../types';
import { bleConnectReportLevel, bleWriteDiagnosticsProperties } from '../transport-diagnostics';

describe('bleConnectReportLevel', () => {
  it('does not report a user-cancelled picker dismissal (null)', () => {
    expect(bleConnectReportLevel('user_cancelled')).toBeNull();
  });

  it('downgrades environmental failures to warning', () => {
    expect(bleConnectReportLevel('board_not_found')).toBe('warning');
    expect(bleConnectReportLevel('connect_failed')).toBe('warning');
    expect(bleConnectReportLevel('permission_denied')).toBe('warning');
  });

  it('keeps genuine faults at error level', () => {
    expect(bleConnectReportLevel('unavailable')).toBe('error');
    expect(bleConnectReportLevel('service_missing')).toBe('error');
    expect(bleConnectReportLevel('unknown')).toBe('error');
  });
});

describe('bleWriteDiagnosticsProperties', () => {
  it('returns an empty object for null or undefined diagnostics', () => {
    expect(bleWriteDiagnosticsProperties(null)).toEqual({});
    expect(bleWriteDiagnosticsProperties(undefined)).toEqual({});
  });

  it('drops unreported fields instead of spreading undefined keys (Android reports only MTU/chunking)', () => {
    expect(bleWriteDiagnosticsProperties({ origin: 'js', negotiatedMtu: 247, chunkSize: 244, chunkCount: 2 })).toEqual({
      bleWriteOrigin: 'js',
      bleNegotiatedMtu: 247,
      bleChunkSize: 244,
      bleChunkCount: 2,
    });
  });

  it('maps every field to its ble*-prefixed analytics prop', () => {
    const diagnostics: BleWriteDiagnostics = {
      origin: 'native',
      writeType: 'withoutResponse',
      initialWriteType: 'withoutResponse',
      finalWriteType: 'withResponse',
      writeTypeSource: 'watchdogFallback',
      chunkSize: 244,
      chunkCount: 3,
      negotiatedMaxWriteWithoutResponse: 244,
      negotiatedMtu: 247,
      parkCount: 2,
      peripheralIsReadyFired: true,
      lastResumeSource: 'poll',
      maxParkMs: 30,
      totalParkMs: 45,
      watchdogTripped: false,
      canSendAtTrip: true,
      durationMs: 88,
    };

    expect(bleWriteDiagnosticsProperties(diagnostics)).toEqual({
      bleWriteOrigin: 'native',
      bleWriteType: 'withResponse',
      bleInitialWriteType: 'withoutResponse',
      bleFinalWriteType: 'withResponse',
      bleWriteTypeSource: 'watchdogFallback',
      bleChunkSize: 244,
      bleChunkCount: 3,
      bleMaxWriteWithoutResponse: 244,
      bleNegotiatedMtu: 247,
      bleParkCount: 2,
      blePeripheralIsReadyFired: true,
      bleLastResumeSource: 'poll',
      bleMaxParkMs: 30,
      bleTotalParkMs: 45,
      bleWatchdogTripped: false,
      bleCanSendAtTrip: true,
      bleWriteDurationMs: 88,
    });
  });
});
