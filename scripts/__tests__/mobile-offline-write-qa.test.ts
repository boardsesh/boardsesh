import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertRuntimeReplacement,
  prepareIosQaLaunch,
  MAX_RECEIPT_BYTES,
  parseQaOptions,
  parseQaReceipt,
  waitForQaReceipt,
  type QaReceipt,
} from '../mobile-offline-write-qa';

const nativeCommand = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: nativeCommand,
}));

const runId = '7985-test';
const holding: QaReceipt = {
  runId,
  phase: 'prepare-reload',
  status: 'holding',
  runtimeId: 'old-runtime',
  databaseName: 'qa-7985-test.db',
};
const verified: QaReceipt = {
  ...holding,
  phase: 'verify-reload',
  status: 'passed',
  runtimeId: 'new-runtime',
};

afterEach(() => vi.useRealTimers());

describe('offline write QA evidence', () => {
  it('prewarms the selected Metro port before launching the explicit simulator URL', () => {
    const bundle = 'http://localhost:8103/index.bundle?platform=ios&transform.bytecode=1';
    nativeCommand
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ launchAsset: { url: bundle } }) })
      .mockReturnValueOnce({ status: 0, stdout: '' });
    expect(
      prepareIosQaLaunch({ device: 'dedicated', metroPort: 8103 }, 'com.boardsesh.app', 'http://localhost:8103'),
    ).toEqual(['launch', 'dedicated', 'com.boardsesh.app', '--initialUrl', 'http://localhost:8103']);
    expect(nativeCommand.mock.calls[0][1]).toEqual(
      expect.arrayContaining(['http://localhost:8103/', 'expo-platform: ios']),
    );
    expect(nativeCommand.mock.calls[1][1]).toContain(bundle);
  });

  it('rejects a simulator build baked for a different Metro port before prewarming', () => {
    nativeCommand.mockClear();
    expect(() =>
      prepareIosQaLaunch({ device: 'dedicated', metroPort: 8095 }, 'com.boardsesh.app', 'http://localhost:8081'),
    ).toThrow('BOARDSESH_METRO_PORT=8095');
    expect(nativeCommand).not.toHaveBeenCalled();
  });

  it('fails setup when a running Metro cannot serve its iOS bundle', () => {
    nativeCommand.mockReturnValue({ status: 1, stdout: '' });
    expect(() =>
      prepareIosQaLaunch({ device: 'dedicated', metroPort: 8095 }, 'com.boardsesh.app', 'http://localhost:8095'),
    ).toThrow('prewarm');
  });

  it('re-delivers the first command when inspector readiness precedes JS linking listeners', async () => {
    vi.useFakeTimers();
    const receipts: QaReceipt[] = [];
    const completed: QaReceipt = { ...verified, phase: 'contention' };
    const open = vi.fn(() => {
      if (open.mock.calls.length === 2) {
        receipts.push(completed);
      }
    });
    const waiting = waitForQaReceipt(receipts, 'contention', 'passed', 9000, open);
    await vi.advanceTimersByTimeAsync(2500);
    await expect(waiting).resolves.toEqual(completed);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('re-delivers preparation when the first link reaches the old runtime', async () => {
    vi.useFakeTimers();
    const receipts: QaReceipt[] = [holding];
    const reloaded: QaReceipt = { ...holding, status: 'reloaded', runtimeId: 'replacement-runtime' };
    const reopen = vi.fn(() => {
      if (reopen.mock.calls.length === 2) {
        receipts.push(reloaded);
      }
    });
    const waiting = waitForQaReceipt(receipts, 'prepare-reload', 'reloaded', 9000, reopen);
    await vi.advanceTimersByTimeAsync(2500);
    await expect(waiting).resolves.toEqual(reloaded);
    expect(reopen).toHaveBeenCalledTimes(2);
  });

  it('keeps the original deadline when repeated links receive no acknowledgement', async () => {
    vi.useFakeTimers();
    const reopen = vi.fn();
    const waiting = waitForQaReceipt([holding], 'prepare-reload', 'reloaded', 1000, reopen);
    const rejection = expect(waiting).rejects.toThrow('Timed out after 1000ms');
    await vi.advanceTimersByTimeAsync(1000);
    await rejection;
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it('accepts both full-fixture traces while keeping receipt payloads bounded', () => {
    const trace = Array.from({ length: 500 }, (_, index) => ({
      site: 'reconcile-foreground',
      stage: 'transaction-settled',
      elapsedMs: index,
    }));
    const encoded = JSON.stringify({ ...verified, details: { fresh: { trace }, partial: { trace } } });
    expect(Buffer.byteLength(encoded)).toBeGreaterThan(64 * 1024);
    expect(parseQaReceipt(encoded, runId).status).toBe('passed');
    expect(() =>
      parseQaReceipt(JSON.stringify({ ...verified, details: 'x'.repeat(MAX_RECEIPT_BYTES) }), runId),
    ).toThrow('Receipt too large');
  });
  it('accepts only a replacement JS runtime in the same native process and database', () => {
    expect(() => assertRuntimeReplacement(holding, verified, '1234', '1234')).not.toThrow();
    expect(() => assertRuntimeReplacement(holding, verified, '1234', '5678')).toThrow('Native process changed');
    expect(() =>
      assertRuntimeReplacement(holding, { ...verified, runtimeId: holding.runtimeId }, '1234', '1234'),
    ).toThrow('JavaScript runtime did not change');
    expect(() =>
      assertRuntimeReplacement(holding, { ...verified, databaseName: 'another.db' }, '1234', '1234'),
    ).toThrow('different database');
  });

  it('refuses foreign runs, unsuccessful verification, or missing process identity', () => {
    expect(() => assertRuntimeReplacement(holding, { ...verified, runId: 'other' }, '1234', '1234')).toThrow();
    expect(() => assertRuntimeReplacement(holding, { ...verified, status: 'failed' }, '1234', '1234')).toThrow();
    expect(() => assertRuntimeReplacement(holding, verified, '', '')).toThrow();
  });

  it('does not accept an unrelated or malformed receipt as completion', () => {
    expect(parseQaReceipt(JSON.stringify(verified), runId)).toEqual(verified);
    for (const receipt of [
      null,
      { ...verified, runId: 'other' },
      { ...verified, runtimeId: '' },
      { ...verified, phase: 'unexpected' },
    ]) {
      expect(() => parseQaReceipt(JSON.stringify(receipt), runId)).toThrow();
    }
  });

  it('requires explicit simulators and a bounded timeout before installing anything', () => {
    const args = [
      '--platform',
      'android',
      '--device',
      'emulator-5554',
      '--app-path',
      'test.apk',
      '--output-dir',
      'evidence',
    ];
    expect(parseQaOptions(args)).toMatchObject({ platform: 'android', device: 'emulator-5554', timeoutMs: 600000 });
    expect(() => parseQaOptions([...args, '--timeout-ms', '0'])).toThrow('Invalid timeout');
    expect(() => parseQaOptions([...args, '--metro-port', '70000'])).toThrow('Invalid Metro port');
    expect(parseQaOptions([...args, '--control-port', '8100']).controlPort).toBe(8100);
    expect(() => parseQaOptions([...args, '--control-port', '8095'])).toThrow('Invalid control port');
    expect(() => parseQaOptions([...args, '--control-port', '70000'])).toThrow('Invalid control port');
    expect(() =>
      parseQaOptions(args.map((argument) => (argument === 'emulator-5554' ? 'physical-phone' : argument))),
    ).toThrow('explicit');
    expect(() =>
      parseQaOptions(['--platform', 'ios', '--device', 'booted', '--app-path', 'test.app', '--output-dir', 'evidence']),
    ).toThrow('explicit');
  });
});
