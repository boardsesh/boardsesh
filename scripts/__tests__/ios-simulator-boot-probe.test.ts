import { execFile, fork, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bootProbeLimits,
  executeBootCommand,
  parseBootProbeArgs,
  pinnedDeviceType,
  pinnedRuntime,
  projectAsyncOutcomeEvidence,
  runIosBootProbe,
  runObservedBootWorker,
  runProbeCommand,
  selectPinnedInventory,
  type AsyncRunner,
  type AsyncCommandResult,
  type BootPhase,
  type ObservedWorkerResult,
  type SyncRunner,
} from '../lib/ios-boot-probe';

const existingUuid = 'B15F049C-3892-4D39-971F-064CB053D2D5';
const ownedUuid = '99A0E953-EBC6-43D8-B378-FF8BFF50C579';
const directories: string[] = [];
const fixtureWorkers: ChildProcess[] = [];

afterEach(async () => {
  for (const worker of fixtureWorkers.splice(0)) {
    if (worker.exitCode === null && worker.signalCode === null) {
      worker.kill('SIGKILL');
      await new Promise<void>((done) => {
        const timeout = setTimeout(done, 1_000);
        worker.once('close', () => {
          clearTimeout(timeout);
          done();
        });
      });
    }
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function scratchDirectory(): string {
  const parent = resolve(import.meta.dirname, '../../.boardsesh/boot-probe-tests');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, 'case-'));
  directories.push(directory);
  return directory;
}

function fixtureWorker(directory: string, source: string): () => ChildProcess {
  const file = join(directory, 'worker.mjs');
  writeFileSync(file, source);
  return () => {
    const worker = fork(file, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] });
    fixtureWorkers.push(worker);
    return worker;
  };
}

const runSystem: AsyncRunner = (command, args, timeoutMs) =>
  new Promise((done) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => {
        let exitCode = 0;
        let errorCode: string | null = null;
        if (error) {
          exitCode = 1;
          if (typeof error.code === 'number') {
            exitCode = error.code;
          }
          if (typeof error.code === 'string') {
            errorCode = error.code;
          }
        }
        done({ stdout, stderr, exitCode, signal: error?.signal ?? null, errorCode });
      },
    );
  });

function inventory(): {
  runtimes: { identifier: string; isAvailable: boolean; version: string; buildversion: string }[];
  devicetypes: { identifier: string }[];
  devices: Record<string, { udid: string; name?: string; deviceTypeIdentifier?: string; isAvailable?: boolean }[]>;
} {
  return {
    runtimes: [{ identifier: pinnedRuntime, isAvailable: true, version: '27.2', buildversion: '24B8118' }],
    devicetypes: [{ identifier: pinnedDeviceType }],
    devices: { [pinnedRuntime]: [{ udid: existingUuid.toLowerCase() }] },
  };
}

function syncResult(overrides: Partial<SpawnSyncReturns<string>> = {}): SpawnSyncReturns<string> {
  return {
    pid: 1234,
    status: 0,
    signal: null,
    output: [null, '', ''],
    stdout: '',
    stderr: '',
    ...overrides,
  };
}

interface ProbeFixtureOptions {
  createdReply?: string;
  createFails?: boolean;
  evidenceWriteFails?: boolean;
  shutdownFails?: boolean;
  failedPhase?: BootPhase;
  unprovenDevice?: 'name' | 'type' | 'runtime';
  postCreateInventoryFails?: boolean;
  runtimeUnavailable?: boolean;
  cleanupResults?: Partial<Record<'shutdown' | 'delete', AsyncCommandResult>>;
  throwCleanupAction?: 'shutdown' | 'delete';
}

function probeFixture(options: ProbeFixtureOptions = {}) {
  const evidenceDir = join(scratchDirectory(), 'evidence');
  const commands: { command: string; args: string[]; timeoutMs: number }[] = [];
  const phases: BootPhase[] = [];
  let createdName: string | undefined;
  let deleted = false;
  const run: AsyncRunner = async (command, args, timeoutMs) => {
    commands.push({ command, args, timeoutMs });
    const success = (stdout = '') => ({ stdout, stderr: '', exitCode: 0, signal: null, errorCode: null });
    if (command === 'sw_vers') {
      return success('ProductName: macOS\nProductVersion: 27.2\nBuildVersion: 27C12\nprivate://host-sentinel\n');
    }
    if (command === 'xcodebuild') {
      return success('Xcode 27.2\nBuild version 27B52\nprivate://toolchain-sentinel\n');
    }
    if (command === 'xcrun' && args[0] === '--sdk') {
      if (args[2] === '--show-sdk-version') {
        return success('27.2\n');
      }
      return success('24B8118\n');
    }
    if (command === 'xcrun' && args[0] === 'simctl' && args[1] === 'list') {
      const result = inventory();
      if (options.runtimeUnavailable) {
        result.runtimes[0].isAvailable = false;
      }
      if (createdName && options.postCreateInventoryFails) {
        return { stdout: '', stderr: 'private-inventory-sentinel', exitCode: 1, signal: null, errorCode: null };
      }
      if (createdName && !deleted) {
        let runtime = pinnedRuntime;
        if (options.unprovenDevice === 'runtime') {
          runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-27-1';
          result.devices[runtime] = [];
        }
        let name = createdName;
        if (options.unprovenDevice === 'name') {
          name = 'Different task simulator';
        }
        let deviceTypeIdentifier = pinnedDeviceType;
        if (options.unprovenDevice === 'type') {
          deviceTypeIdentifier = 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro-Max';
        }
        result.devices[runtime].push({
          udid: ownedUuid,
          name,
          deviceTypeIdentifier,
          isAvailable: true,
        });
      }
      return success(JSON.stringify(result));
    }
    if (command === 'xcrun' && args[0] === 'simctl' && args[1] === 'create') {
      createdName = args[2];
      if (options.evidenceWriteFails) {
        rmSync(evidenceDir, { recursive: true, force: true });
        writeFileSync(evidenceDir, 'blocked');
      }
      if (options.createFails) {
        return {
          stdout: '',
          stderr: 'private-create-sentinel',
          exitCode: null,
          signal: 'SIGKILL',
          errorCode: 'ETIMEDOUT',
        };
      }
      return success(`${options.createdReply ?? ownedUuid}\n`);
    }
    if (command === 'xcrun' && args[0] === 'simctl' && args[1] === 'shutdown') {
      if (options.throwCleanupAction === 'shutdown') {
        throw new Error('private-thrown-cleanup-sentinel');
      }
      if (options.cleanupResults?.shutdown) {
        return options.cleanupResults.shutdown;
      }
      if (options.shutdownFails) {
        return { stdout: '', stderr: 'private-cleanup-sentinel', exitCode: 1, signal: null, errorCode: null };
      }
      return success();
    }
    if (command === 'xcrun' && args[0] === 'simctl' && args[1] === 'delete') {
      if (options.throwCleanupAction === 'delete') {
        throw new Error('private-thrown-cleanup-sentinel');
      }
      if (options.cleanupResults?.delete) {
        return options.cleanupResults.delete;
      }
      deleted = true;
      return success();
    }
    throw new Error('unexpected-fixture-command');
  };
  const runWorker = async (phase: BootPhase, uuid: string, signal: AbortSignal): Promise<ObservedWorkerResult> => {
    expect(uuid).toBe(ownedUuid);
    expect(signal.aborted).toBe(false);
    phases.push(phase);
    let exitCode = 0;
    let errorCode: string | null = null;
    if (options.failedPhase === phase) {
      exitCode = 1;
      errorCode = 'ETIMEDOUT';
    }
    return {
      phase,
      outcome: {
        exitCode,
        signal: null,
        errorCode,
        timedOut: errorCode === 'ETIMEDOUT',
        durationMs: 1,
        stdoutBytes: 0,
        stderrBytes: 0,
        pid: 1234,
      },
      failure: null,
      forcedTermination: false,
      workerExitCode: 0,
      workerSignal: null,
      workerClosed: true,
      ownedProcessesClosed: true,
      observations: [],
      processReadFailures: [],
    };
  };
  return { evidenceDir, commands, phases, run, runWorker };
}

class ObservedWorkerFixture extends EventEmitter {
  readonly pid = 900_000_002;
  connected = true;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  private finished = false;

  constructor() {
    super();
    queueMicrotask(() => {
      if (!this.finished) {
        this.emit('message', { kind: 'intent', phase: 'boot', uuid: ownedUuid });
      }
    });
  }

  send(message: unknown, callback?: (error: Error | null) => void): boolean {
    const payload = message as { kind?: string };
    queueMicrotask(() => {
      callback?.(null);
      if (this.finished) {
        return;
      }
      if (payload.kind === 'ack') {
        this.emit('message', {
          kind: 'result',
          phase: 'boot',
          outcome: {
            exitCode: 0,
            signal: null,
            errorCode: null,
            timedOut: false,
            durationMs: 1,
            stdoutBytes: 0,
            stderrBytes: 0,
            pid: null,
          },
        });
      }
      if (payload.kind === 'ack' || payload.kind === 'cancel') {
        this.finish(0, null);
      }
    });
    return true;
  }

  disconnect(): void {
    if (this.connected) {
      this.connected = false;
      this.emit('disconnect');
    }
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.finish(null, signal);
    return true;
  }

  private finish(exitCode: number | null, signal: NodeJS.Signals | null): void {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.exitCode = exitCode;
    this.signalCode = signal;
    this.disconnect();
    this.emit('exit', exitCode, signal);
    this.emit('close', exitCode, signal);
  }
}

async function observeReadFixture(failingRead: number, fail: () => Promise<AsyncCommandResult>) {
  let worker: ObservedWorkerFixture | undefined;
  let reads = 0;
  let clock = 0;
  return runObservedBootWorker('boot', ownedUuid, {
    createWorker: () => {
      worker = new ObservedWorkerFixture();
      return worker as unknown as ChildProcess;
    },
    run: async () => {
      reads += 1;
      if (reads === failingRead) {
        return fail();
      }
      const rows = ['1 0 Thu Dec 10 10:00:00 2026 S /sbin/launchd'];
      if (worker && worker.exitCode === null && worker.signalCode === null) {
        rows.push(`${worker.pid} ${process.pid} Thu Dec 10 10:00:00 2026 S /private-successful-ps-sentinel/node`);
      }
      return { stdout: `${rows.join('\n')}\n`, stderr: '', exitCode: 0, signal: null, errorCode: null };
    },
    now: () => {
      clock += 5;
      return clock;
    },
    persistIntent: () => {},
    resourceSnapshot: () => ({ freeMemoryBytes: 1_024 }),
    guardMs: 50,
    observerMs: 1,
    joinMs: 20,
    kill: () => {
      throw new Error('fixture-must-not-signal-a-process');
    },
  });
}

describe('boot-only probe command contract', () => {
  it('accepts only an evidence directory and refuses target/app/worker overrides', () => {
    expect(parseBootProbeArgs(['--evidence-dir', '.boardsesh/evidence'])).toEqual({
      evidenceDir: resolve('.boardsesh/evidence'),
    });
    for (const args of [
      [],
      ['--app', 'Boardsesh.app'],
      ['--worker', 'boot', existingUuid],
      ['--runtime', pinnedRuntime],
      ['--device', existingUuid],
      ['--evidence-dir', '--device'],
      ['--evidence-dir', 'output', '--evidence-dir', 'another'],
    ]) {
      expect(() => parseBootProbeArgs(args)).toThrow('invalid-arguments');
    }
  });

  it('requires the exact available runtime/type and records every preexisting UUID case-insensitively', () => {
    const selected = selectPinnedInventory(inventory());
    expect(selected).toEqual({
      runtime: { identifier: pinnedRuntime, version: '27.2', buildversion: '24B8118' },
      deviceType: { identifier: pinnedDeviceType },
      existingUuids: new Set([existingUuid]),
    });
    const unavailable = inventory();
    unavailable.runtimes[0].isAvailable = false;
    expect(() => selectPinnedInventory(unavailable)).toThrow('pinned-inventory-unavailable');
    const alternate = inventory();
    alternate.runtimes[0].identifier = 'com.apple.CoreSimulator.SimRuntime.iOS-27-1';
    expect(() => selectPinnedInventory(alternate)).toThrow('pinned-inventory-unavailable');
    const wrongType = inventory();
    wrongType.devicetypes[0].identifier = 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro-Max';
    expect(() => selectPinnedInventory(wrongType)).toThrow('pinned-inventory-unavailable');
    const duplicated = inventory();
    duplicated.runtimes.push(duplicated.runtimes[0]);
    expect(() => selectPinnedInventory(duplicated)).toThrow('pinned-inventory-unavailable');
  });

  it('fails closed on malformed device ownership and nonliteral metadata', () => {
    const malformed = inventory();
    malformed.devices[pinnedRuntime][0].udid = 'not-a-uuid';
    expect(() => selectPinnedInventory(malformed)).toThrow('invalid-inventory');
    const privateMetadata = inventory();
    privateMetadata.runtimes[0].buildversion = 'private://token/sentinel';
    expect(() => selectPinnedInventory(privateMetadata)).toThrow('invalid-metadata');
  });

  it.each([
    { phase: 'boot' as const, suffix: [], timeout: 120_000 },
    { phase: 'bootstatus' as const, suffix: ['-b'], timeout: 180_000 },
  ])('reproduces exact Release $phase arguments and wrapper limits without app work', ({ phase, suffix, timeout }) => {
    const calls: Parameters<SyncRunner>[] = [];
    const run: SyncRunner = (...args) => {
      calls.push(args);
      return syncResult({ stdout: 'private stdout sentinel', stderr: 'private stderr sentinel' });
    };
    let clock = 100;
    const outcome = executeBootCommand(phase, ownedUuid, run, () => {
      clock += 7;
      return clock;
    });
    expect(calls).toEqual([
      [
        'xcrun',
        ['simctl', phase, ownedUuid, ...suffix],
        { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 },
      ],
    ]);
    expect(outcome).toMatchObject({
      exitCode: 0,
      signal: null,
      errorCode: null,
      timedOut: false,
      durationMs: 7,
      stdoutBytes: 23,
      stderrBytes: 23,
    });
    expect(JSON.stringify(outcome)).not.toContain('sentinel');
    expect(bootProbeLimits.bootMs).toBe(120_000);
    expect(bootProbeLimits.bootstatusMs).toBe(180_000);
  });

  it('preserves a true timeout outcome without retaining its private error message or stdout', () => {
    const error = Object.assign(new Error('private://credential-sentinel'), { code: 'ETIMEDOUT' });
    const outcome = executeBootCommand('bootstatus', ownedUuid, () =>
      syncResult({ status: null, signal: 'SIGKILL', stdout: 'private-output-sentinel', error }),
    );
    expect(outcome).toMatchObject({ exitCode: null, signal: 'SIGKILL', errorCode: 'ETIMEDOUT', timedOut: true });
    expect(JSON.stringify(outcome)).not.toContain('sentinel');
    let called = false;
    expect(() =>
      executeBootCommand('boot', 'invalid', () => {
        called = true;
        return syncResult();
      }),
    ).toThrow('invalid-worker-command');
    expect(called).toBe(false);
  });
});

describe('independent boot worker observation', () => {
  it.each([
    { command: 'simctl', reuse: false, targeted: true },
    { command: 'xcrun', reuse: false, targeted: true },
    { command: 'simctl', reuse: true, targeted: false },
    { command: 'CoreSimulatorService', reuse: false, targeted: false },
  ])('authorizes $command cleanup only for the captured birth (reuse=$reuse)', async ({ command, reuse, targeted }) => {
    const directory = scratchDirectory();
    const createFixture = fixtureWorker(
      directory,
      `process.send({ kind: 'intent', phase: 'boot', uuid: ${JSON.stringify(ownedUuid)} });
process.once('message', () => {
  process.send({ kind: 'result', phase: 'boot', outcome: {exitCode:0,signal:null,errorCode:null,timedOut:false,durationMs:1,stdoutBytes:0,stderrBytes:0,pid:null} }, () => { process.disconnect(); process.exit(0); });
});
`,
    );
    let worker: ChildProcess | undefined;
    let removed = false;
    const targetedPids: number[] = [];
    const descendantPid = 900_000_001;
    const run: AsyncRunner = async () => {
      if (!worker?.pid) {
        throw new Error('fixture-worker-not-created');
      }
      const live = worker.exitCode === null && worker.signalCode === null;
      const rows = ['1 0 Thu Dec 10 10:00:00 2026 S /sbin/launchd'];
      if (live) {
        rows.push(`${worker.pid} ${process.pid} Thu Dec 10 10:00:00 2026 S /bin/node`);
      }
      if (!removed) {
        let birth = 'Thu Dec 10 10:00:01 2026';
        if (!live && reuse) {
          birth = 'Thu Dec 10 10:00:02 2026';
        }
        let parentPid = 1;
        if (live) {
          parentPid = worker.pid;
        }
        rows.push(`${descendantPid} ${parentPid} ${birth} S /fixture/${command}`);
      }
      return { stdout: `${rows.join('\n')}\n`, stderr: '', exitCode: 0, signal: null, errorCode: null };
    };
    const result = await runObservedBootWorker('boot', ownedUuid, {
      createWorker: () => {
        worker = createFixture();
        return worker;
      },
      run,
      now: () => performance.now(),
      persistIntent: () => {},
      resourceSnapshot: () => ({ samples: 0 }),
      guardMs: 1_000,
      observerMs: 20,
      joinMs: 100,
      kill: (pid, signal) => {
        expect(signal).toBe('SIGKILL');
        targetedPids.push(pid);
        removed = true;
      },
    });
    expect(targetedPids).toEqual(targeted ? [descendantPid] : []);
    expect(result.workerClosed).toBe(true);
    if (command === 'CoreSimulatorService') {
      expect(result.failure).not.toBeNull();
      expect(result.ownedProcessesClosed).toBe(false);
    }
  });

  it('withholds acknowledgement for a worker row with the wrong root parent', async () => {
    const directory = scratchDirectory();
    const acknowledgedPath = join(directory, 'acknowledged');
    const createFixture = fixtureWorker(
      directory,
      `import { writeFileSync } from 'node:fs';
process.send({ kind: 'intent', phase: 'boot', uuid: ${JSON.stringify(ownedUuid)} });
process.on('message', (message) => { if (message.kind === 'ack') { writeFileSync(${JSON.stringify(acknowledgedPath)}, 'acknowledged'); } });
setTimeout(() => process.exit(0), 1000);
`,
    );
    let worker: ChildProcess | undefined;
    let intents = 0;
    const targetedPids: number[] = [];
    const result = await runObservedBootWorker('boot', ownedUuid, {
      createWorker: () => {
        worker = createFixture();
        return worker;
      },
      run: async () => ({
        stdout: `1 0 Thu Dec 10 10:00:00 2026 S /sbin/launchd\n${worker?.pid} ${process.pid + 1} Thu Dec 10 10:00:00 2026 S /bin/node\n`,
        stderr: '',
        exitCode: 0,
        signal: null,
        errorCode: null,
      }),
      now: () => performance.now(),
      persistIntent: () => {
        intents += 1;
      },
      resourceSnapshot: () => ({ samples: 0 }),
      guardMs: 100,
      observerMs: 10,
      joinMs: 100,
      kill: (pid) => {
        targetedPids.push(pid);
      },
    });
    expect(intents).toBe(0);
    expect(targetedPids).toEqual([]);
    expect(existsSync(acknowledgedPath)).toBe(false);
    expect(result.failure).not.toBeNull();
  });

  it('loads the actual TypeScript worker entry and joins public cancellation before acknowledgement', async () => {
    const directory = scratchDirectory();
    const entry = resolve(import.meta.dirname, '../ios-simulator-boot-probe.ts');
    const callerPath = join(directory, 'caller.ts');
    const evidencePath = join(directory, 'caller-result.json');
    writeFileSync(
      callerPath,
      `import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const events: {stage:string;exitCode?:number|null;signal?:string|null;result?:boolean;errorCode?:string}[] = [];
function record(stage:string, details:Record<string, unknown> = {}) {
  events.push({stage,...details});
  writeFileSync(${JSON.stringify(evidencePath)}, JSON.stringify({events}));
}
record('caller-start');
process.once('exit', (exitCode) => record('caller-exit', {exitCode}));
const worker = fork(${JSON.stringify(entry)}, ['--worker', 'boot', ${JSON.stringify(ownedUuid)}], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
worker.once('disconnect', () => record('ipc-disconnect-event'));
worker.once('exit', (exitCode, signal) => record('worker-exit', {exitCode,signal}));
worker.once('error', (error:NodeJS.ErrnoException) => {
  let errorCode='UNKNOWN';
  if (error.code === 'ERR_IPC_CHANNEL_CLOSED' || error.code === 'ENOENT' || error.code === 'EACCES') { errorCode=error.code; }
  record('worker-error', {errorCode});
});
worker.once('close', (exitCode, signal) => {
  clearTimeout(timer);
  record('worker-close', {exitCode,signal});
});
const timer = setTimeout(() => { record('guard-fired'); const result=worker.kill('SIGKILL'); record('guard-kill-return', {result}); }, 3000);
worker.on('message', (message: unknown) => {
  const payload = message as {kind?:string;phase?:string;uuid?:string};
  if (payload.kind === 'intent' && payload.phase === 'boot' && payload.uuid === ${JSON.stringify(ownedUuid)}) {
    record('matching-intent');
    record('cancel-send-call');
    const result = worker.send({kind:'cancel'}, (error) => {
      if (error) { record('cancel-send-failed'); } else { record('cancel-send-callback'); }
    });
    record('cancel-send-return', {result});
  } else {
    record('non-intent-message');
  }
});
`,
    );
    const caller = await runSystem('vp', ['exec', 'tsx', callerPath], 5_000);
    const observed = JSON.parse(readFileSync(evidencePath, 'utf8')) as {
      events: { stage: string; exitCode?: number | null; signal?: string | null }[];
    };
    const retainedDir = resolve(import.meta.dirname, '../../.boardsesh/boot-probe-entry-observations');
    mkdirSync(retainedDir, { recursive: true });
    writeFileSync(
      join(retainedDir, `worker-entry-${Date.now()}.json`),
      JSON.stringify(
        { caller: { exitCode: caller.exitCode, signal: caller.signal, errorCode: caller.errorCode }, ...observed },
        null,
        2,
      ),
    );
    expect(caller.exitCode).toBe(0);
    expect(observed.events).toContainEqual({ stage: 'matching-intent' });
    expect(observed.events).toContainEqual({ stage: 'worker-exit', exitCode: 0, signal: null });
    expect(observed.events).toContainEqual({ stage: 'worker-close', exitCode: 0, signal: null });
    expect(observed.events.map((event) => event.stage)).not.toContain('guard-fired');
  }, 10_000);

  it('keeps observing a synchronously blocked worker and joins it after the guard fails', async () => {
    const directory = scratchDirectory();
    const returnedPath = join(directory, 'sync-returned');
    const createWorker = fixtureWorker(
      directory,
      `import { writeFileSync } from 'node:fs';
process.send({ kind: 'intent', phase: 'boot', uuid: ${JSON.stringify(ownedUuid)} });
process.once('message', (message) => {
  if (message.kind !== 'ack') { process.exit(2); }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
  writeFileSync(${JSON.stringify(returnedPath)}, 'returned');
  process.disconnect();
});

`,
    );
    let samples = 0;
    let intents = 0;
    const started = performance.now();
    const result = await runObservedBootWorker('boot', ownedUuid, {
      createWorker,
      run: runSystem,
      now: () => performance.now(),
      persistIntent: () => {
        intents += 1;
      },
      resourceSnapshot: () => ({ samples: ++samples }),
      guardMs: 500,
      observerMs: 20,
      joinMs: 1_000,
    });
    expect(intents).toBe(1);
    expect(samples).toBeGreaterThan(1);
    expect(result.failure).not.toBeNull();
    expect(
      result.forcedTermination,
      JSON.stringify({
        failure: result.failure,
        workerExitCode: result.workerExitCode,
        workerSignal: result.workerSignal,
        observations: result.observations.length,
        returned: existsSync(returnedPath),
      }),
    ).toBe(true);
    expect(result.workerClosed).toBe(true);
    expect(result.ownedProcessesClosed).toBe(true);
    expect(result.outcome).toBeNull();
    expect(existsSync(returnedPath)).toBe(false);
    expect(performance.now() - started).toBeLessThan(4_000);
  });

  it('reports an unresolved unallowed descendant after worker exit and does not kill it', async () => {
    const directory = scratchDirectory();
    const descendantPidPath = join(directory, 'descendant-pid');
    const releasePath = join(directory, 'release-worker');
    const createWorker = fixtureWorker(
      directory,
      `import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
process.send({ kind: 'intent', phase: 'boot', uuid: ${JSON.stringify(ownedUuid)} });
process.once('message', (message) => {
  if (message.kind !== 'ack') { process.exit(2); }
  const descendant = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 4000)'], { stdio: 'ignore' });
  writeFileSync(${JSON.stringify(descendantPidPath)}, String(descendant.pid));
  const timer = setInterval(() => {
    if (existsSync(${JSON.stringify(releasePath)})) { clearInterval(timer); process.disconnect(); process.exit(0); }
  }, 10);
});
`,
    );
    const observeAndRelease: AsyncRunner = async (command, args, timeoutMs) => {
      const response = await runSystem(command, args, timeoutMs);
      if (existsSync(descendantPidPath)) {
        const descendantPid = Number(readFileSync(descendantPidPath, 'utf8'));
        if (response.stdout.split('\n').some((line) => Number(line.trim().split(/\s+/)[0]) === descendantPid)) {
          writeFileSync(releasePath, 'observed');
        }
      }
      return response;
    };
    let cleanupSucceeded = true;
    try {
      const result = await runObservedBootWorker('boot', ownedUuid, {
        createWorker,
        run: observeAndRelease,
        now: () => performance.now(),
        persistIntent: () => {},
        resourceSnapshot: () => ({ samples: 0 }),
        guardMs: 1_500,
        observerMs: 20,
        joinMs: 1_000,
      });
      expect(result.failure).not.toBeNull();
      expect(result.workerClosed).toBe(true);
      expect(result.ownedProcessesClosed).toBe(false);
      expect(existsSync(descendantPidPath)).toBe(true);
      const descendantPid = Number(readFileSync(descendantPidPath, 'utf8'));
      const state = await runSystem('ps', ['-p', String(descendantPid), '-o', 'stat='], 1_000);
      expect(state.stdout.trim()).not.toBe('');
      expect(state.stdout.trim().startsWith('Z')).toBe(false);
    } finally {
      if (existsSync(descendantPidPath)) {
        const descendantPid = Number(readFileSync(descendantPidPath, 'utf8'));
        const deadline = performance.now() + 5_000;
        let exited = false;
        while (performance.now() < deadline) {
          const state = await runSystem('ps', ['-p', String(descendantPid), '-o', 'stat='], 1_000);
          if (state.stdout.trim() === '' || state.stdout.trim().startsWith('Z')) {
            exited = true;
            break;
          }
          await new Promise<void>((done) => setTimeout(done, 50));
        }
        cleanupSucceeded = exited;
      }
    }
    expect(cleanupSucceeded, 'fixture descendant did not self-exit').toBe(true);
  }, 10_000);

  it('projects a valid worker result without retaining an extra private property', async () => {
    const directory = scratchDirectory();
    const outcome = {
      exitCode: 0,
      signal: null,
      errorCode: null,
      timedOut: false,
      durationMs: 1,
      stdoutBytes: 0,
      stderrBytes: 0,
      pid: null,
    };
    const createWorker = fixtureWorker(
      directory,
      `process.send({ kind: 'intent', phase: 'boot', uuid: ${JSON.stringify(ownedUuid)} });
process.once('message', (message) => {
  if (message.kind !== 'ack') { process.exit(2); }
  process.send({ kind: 'result', phase: 'boot', outcome: ${JSON.stringify({ ...outcome, privateProperty: 'private-result-sentinel' })} }, () => process.disconnect());
});
`,
    );
    const result = await runObservedBootWorker('boot', ownedUuid, {
      createWorker,
      run: runSystem,
      now: () => performance.now(),
      persistIntent: () => {},
      resourceSnapshot: () => ({ samples: 0 }),
      guardMs: 500,
      observerMs: 20,
      joinMs: 1_000,
    });
    expect(result.outcome).toEqual(outcome);
    expect(result.failure).toBeNull();
    expect(result.workerClosed).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-result-sentinel');
  });

  it('never acknowledges an intent for an unowned simulator', async () => {
    const directory = scratchDirectory();
    const acknowledgedPath = join(directory, 'acknowledged');
    const createWorker = fixtureWorker(
      directory,
      `import { writeFileSync } from 'node:fs';
process.send({ kind: 'intent', phase: 'boot', uuid: ${JSON.stringify(existingUuid)} });
process.on('message', (message) => { if (message.kind === 'ack') { writeFileSync(${JSON.stringify(acknowledgedPath)}, 'acknowledged'); } });
setTimeout(() => process.exit(0), 1000);
`,
    );
    let intents = 0;
    const result = await runObservedBootWorker('boot', ownedUuid, {
      createWorker,
      run: runSystem,
      now: () => performance.now(),
      persistIntent: () => {
        intents += 1;
      },
      resourceSnapshot: () => ({ samples: 0 }),
      guardMs: 500,
      observerMs: 20,
      joinMs: 1_000,
    });
    expect(intents).toBe(0);
    expect(existsSync(acknowledgedPath)).toBe(false);
    expect(result.failure).not.toBeNull();
    expect(result.outcome).toBeNull();
    expect(result.workerClosed).toBe(true);
  });

  it.each(['cancel', 'write-failure'])(
    'withholds acknowledgement when intent recording encounters %s',
    async (interruption) => {
      const directory = scratchDirectory();
      const acknowledgedPath = join(directory, 'acknowledged');
      const cancellation = new AbortController();
      const createWorker = fixtureWorker(
        directory,
        `import { writeFileSync } from 'node:fs';
process.send({ kind: 'intent', phase: 'bootstatus', uuid: ${JSON.stringify(ownedUuid)} });
process.on('message', (message) => { if (message.kind === 'ack') { writeFileSync(${JSON.stringify(acknowledgedPath)}, 'acknowledged'); } });
setTimeout(() => process.exit(0), 1000);
`,
      );
      const result = await runObservedBootWorker('bootstatus', ownedUuid, {
        createWorker,
        run: runSystem,
        now: () => performance.now(),
        persistIntent: () => {
          if (interruption === 'cancel') {
            cancellation.abort();
          } else {
            throw new Error('private-write-sentinel');
          }
        },
        resourceSnapshot: () => ({ samples: 0 }),
        guardMs: 500,
        observerMs: 20,
        joinMs: 1_000,
        signal: cancellation.signal,
      });
      expect(existsSync(acknowledgedPath)).toBe(false);
      expect(result.failure).not.toBeNull();
      expect(result.outcome).toBeNull();
      expect(result.workerClosed).toBe(true);
      expect(JSON.stringify(result)).not.toContain('private-write-sentinel');
    },
  );
});

describe('projected command diagnostics', () => {
  it('projects only fixed outcome fields and keeps missing lifecycle flags unknown', () => {
    const candidate = {
      stdout: 'private-stdout-sentinel',
      stderr: 'private-stderr-sentinel',
      exitCode: 7,
      signal: null,
      errorCode: null,
      privateProperty: 'private-extra-sentinel',
    };
    expect(projectAsyncOutcomeEvidence(candidate, 2_000, 7)).toEqual({
      budgetMs: 2_000,
      elapsedMs: 7,
      exitCode: 7,
      signal: null,
      errorCode: null,
      timedOut: null,
      stdioForcedClosed: null,
      childExited: null,
      childClosed: null,
      stdoutBytes: Buffer.byteLength(candidate.stdout),
      stderrBytes: Buffer.byteLength(candidate.stderr),
    });
    expect(JSON.stringify(projectAsyncOutcomeEvidence(candidate, 2_000, 7))).not.toContain('sentinel');
  });

  it('maps unknown signal and error strings to fixed categories without inventing lifecycle flags', () => {
    const projected = projectAsyncOutcomeEvidence(
      { signal: 'private-signal-sentinel', errorCode: 'private-errno-sentinel', timedOut: 'private-flag-sentinel' },
      2_000,
      5,
    );
    expect(projected).toMatchObject({
      exitCode: null,
      signal: 'UNKNOWN',
      errorCode: 'UNKNOWN',
      timedOut: null,
      childExited: null,
      childClosed: null,
    });
    expect(JSON.stringify(projected)).not.toContain('sentinel');
  });

  it.each([
    { stage: 'observe', failingRead: 1 },
    { stage: 'validate-owned', failingRead: 2 },
    { stage: 'verify-closed', failingRead: 3 },
  ])('identifies a nonzero ps outcome at $stage without storing raw output', async ({ stage, failingRead }) => {
    const result = await observeReadFixture(failingRead, async () => ({
      stdout: 'private-ps-output-sentinel',
      stderr: 'private-ps-error-sentinel',
      exitCode: 3,
      signal: null,
      errorCode: null,
      privateProperty: 'private-runner-extra-sentinel',
    }));
    expect(result.failure).not.toBeNull();
    expect(result.processReadFailures).toHaveLength(1);
    expect(result.processReadFailures[0]).toMatchObject({
      stage,
      category: 'command-failed',
      parseCategory: 'unknown',
      budgetMs: bootProbeLimits.psMs,
      exitCode: 3,
      signal: null,
      errorCode: null,
      timedOut: null,
      stdioForcedClosed: null,
      childExited: null,
      childClosed: null,
    });
    expect(result.processReadFailures[0].elapsedMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(result)).not.toContain('sentinel');
  });

  it.each([
    {
      label: 'timed-out',
      exitCode: null,
      signal: 'SIGKILL',
      errorCode: 'ETIMEDOUT',
      timedOut: true,
      childClosed: true,
    },
    {
      label: 'unjoined',
      exitCode: 0,
      signal: null,
      errorCode: 'CHILD_CLOSE_UNJOINED',
      timedOut: false,
      childClosed: false,
    },
  ])(
    'preserves the $label lifecycle separately from parser failure',
    async ({ exitCode, signal, errorCode, timedOut, childClosed }) => {
      const result = await observeReadFixture(2, async () => ({
        stdout: '',
        stderr: 'private-timeout-sentinel',
        exitCode,
        signal,
        errorCode,
        timedOut,
        stdioForcedClosed: true,
        childExited: true,
        childClosed,
      }));
      expect(result.processReadFailures[0]).toMatchObject({
        stage: 'validate-owned',
        category: 'command-failed',
        parseCategory: 'unknown',
        exitCode,
        signal,
        errorCode,
        timedOut,
        stdioForcedClosed: true,
        childExited: true,
        childClosed,
      });
      expect(JSON.stringify(result)).not.toContain('sentinel');
    },
  );

  it.each([
    { parseCategory: 'missing-newline', stdout: 'private-row-sentinel' },
    { parseCategory: 'invalid-row', stdout: 'private-row-sentinel\n' },
    { parseCategory: 'empty-table', stdout: '\n' },
  ])('reports a successful ps command rejected as $parseCategory', async ({ parseCategory, stdout }) => {
    const result = await observeReadFixture(2, async () => ({
      stdout,
      stderr: '',
      exitCode: 0,
      signal: null,
      errorCode: null,
    }));
    expect(result.processReadFailures[0]).toMatchObject({
      stage: 'validate-owned',
      category: 'parse-failed',
      parseCategory,
      exitCode: 0,
      signal: null,
      errorCode: null,
    });
    expect(JSON.stringify(result)).not.toContain('sentinel');
  });

  it('records a thrown runner at its stage without persisting the private exception', async () => {
    const result = await observeReadFixture(3, async () => {
      throw new Error('private-thrown-runner-sentinel');
    });
    expect(result.processReadFailures[0]).toMatchObject({
      stage: 'verify-closed',
      category: 'run-threw',
      parseCategory: 'unknown',
      budgetMs: bootProbeLimits.psMs,
      exitCode: null,
      signal: null,
      timedOut: null,
      childExited: null,
      childClosed: null,
    });
    expect(JSON.stringify(result)).not.toContain('sentinel');
  });

  it('retains only projected ownership rows when every process read succeeds', async () => {
    const result = await observeReadFixture(0, async () => {
      throw new Error('unexpected-fixture-failure');
    });
    expect(result.failure).toBeNull();
    expect(result.processReadFailures).toEqual([]);
    expect(
      result.observations.some((observation) => observation.processes.some((entry) => entry.command === 'worker')),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-successful-ps-sentinel');
  });
});

describe('public asynchronous command lifecycle', () => {
  it('fails at the stdio deadline while preserving an already successful direct-child exit', async () => {
    const directory = scratchDirectory();
    const descendantPidPath = join(directory, 'descendant-pid');
    const directPath = join(directory, 'direct.mjs');
    writeFileSync(
      directPath,
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const descendant = spawn(process.execPath, ['-e', 'process.stdout.write("private-stdout-sentinel"); setTimeout(() => process.exit(0), 3000)'], { stdio: ['ignore', 1, 2] });
writeFileSync(${JSON.stringify(descendantPidPath)}, String(descendant.pid));
process.exit(0);
`,
    );
    const started = performance.now();
    let cleanupSucceeded = true;
    try {
      const outcome = await runProbeCommand(process.execPath, [directPath], 500);
      expect(outcome).toMatchObject({
        exitCode: 0,
        signal: null,
        errorCode: 'ETIMEDOUT',
        timedOut: true,
        stdioForcedClosed: true,
        childExited: true,
        childClosed: true,
      });
      expect(performance.now() - started).toBeLessThan(2_000);
    } finally {
      if (existsSync(descendantPidPath)) {
        const descendantPid = Number(readFileSync(descendantPidPath, 'utf8'));
        const deadline = performance.now() + 4_000;
        cleanupSucceeded = false;
        while (performance.now() < deadline) {
          const state = await runSystem('ps', ['-p', String(descendantPid), '-o', 'stat='], 1_000);
          if (state.stdout.trim() === '') {
            cleanupSucceeded = true;
            break;
          }
          await new Promise<void>((done) => setTimeout(done, 50));
        }
      }
    }
    expect(cleanupSucceeded, 'fixture descendant did not self-exit').toBe(true);
  }, 10_000);

  it('preserves actual SIGKILL and null exit when the direct process exceeds its deadline', async () => {
    const outcome = await runProbeCommand(process.execPath, ['-e', 'setInterval(() => {}, 10000)'], 200);
    expect(outcome).toMatchObject({
      exitCode: null,
      signal: 'SIGKILL',
      errorCode: 'ETIMEDOUT',
      timedOut: true,
      childExited: true,
      childClosed: true,
    });
  });

  it('fails bounded output capture rather than retaining an unbounded stream', async () => {
    const outcome = await runProbeCommand(
      process.execPath,
      ['-e', 'process.stdout.write("s".repeat(2 * 1024 * 1024))'],
      1_000,
    );
    expect(outcome.errorCode).toBe('ENOBUFS');
    expect(outcome.stdout.length).toBeLessThanOrEqual(1024 * 1024);
    expect(outcome.childExited).toBe(true);
    expect(outcome.childClosed).toBe(true);
  });
});

describe('projected cleanup diagnostics', () => {
  it('retains both actual cleanup outcomes while preserving the original boot failure', async () => {
    const shutdown = {
      stdout: 'private-shutdown-output-sentinel',
      stderr: 'private-shutdown-error-sentinel',
      exitCode: null,
      signal: 'SIGKILL',
      errorCode: 'ETIMEDOUT',
      timedOut: true,
      stdioForcedClosed: true,
      childExited: true,
      childClosed: true,
      privateProperty: 'private-shutdown-extra-sentinel',
    };
    const deletion = {
      stdout: 'private-delete-output-sentinel',
      stderr: 'private-delete-error-sentinel',
      exitCode: 9,
      signal: null,
      errorCode: null,
      privateProperty: 'private-delete-extra-sentinel',
    };
    const fixture = probeFixture({ failedPhase: 'boot', cleanupResults: { shutdown, delete: deletion } });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.failure).toBe('boot-command-failed');
    expect(summary.cleanupFailures).toEqual(['shutdown-failed', 'delete-failed']);
    expect(summary.cleanupOutcomes).toHaveLength(2);
    expect(summary.cleanupOutcomes[0]).toMatchObject({
      action: 'shutdown',
      budgetMs: bootProbeLimits.cleanupMs,
      exitCode: null,
      signal: 'SIGKILL',
      errorCode: 'ETIMEDOUT',
      timedOut: true,
      stdioForcedClosed: true,
      childExited: true,
      childClosed: true,
      stdoutBytes: Buffer.byteLength(shutdown.stdout),
      stderrBytes: Buffer.byteLength(shutdown.stderr),
    });
    expect(summary.cleanupOutcomes[1]).toMatchObject({
      action: 'delete',
      budgetMs: bootProbeLimits.cleanupMs,
      exitCode: 9,
      signal: null,
      errorCode: null,
      timedOut: null,
      stdioForcedClosed: null,
      childExited: null,
      childClosed: null,
    });
    expect(summary.cleanupOutcomes.every((outcome) => outcome.elapsedMs !== null && outcome.elapsedMs >= 0)).toBe(true);
    expect(summary.status).toBe('failed');
    expect(fixture.phases).toEqual(['boot']);
    expect(JSON.stringify(summary)).not.toContain('sentinel');
    expect(readFileSync(join(fixture.evidenceDir, 'summary.json'), 'utf8')).not.toContain('sentinel');
  });

  it('records an issued cleanup call that throws without claiming child completion', async () => {
    const fixture = probeFixture({ failedPhase: 'boot', throwCleanupAction: 'shutdown' });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.failure).toBe('boot-command-failed');
    expect(summary.cleanupOutcomes[0]).toMatchObject({
      action: 'shutdown',
      budgetMs: bootProbeLimits.cleanupMs,
      exitCode: null,
      signal: null,
      timedOut: null,
      stdioForcedClosed: null,
      childExited: null,
      childClosed: null,
      stdoutBytes: null,
      stderrBytes: null,
    });
    expect(summary.cleanupOutcomes[1]).toMatchObject({
      action: 'delete',
      exitCode: 0,
      childExited: null,
      childClosed: null,
    });
    expect(summary.cleanupFailures).toEqual(['shutdown-failed']);
    expect(summary.ownedDeviceDeleted).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('sentinel');
  });
});

describe('owned simulator lifecycle', () => {
  it('retains actual toolchain metadata when the fixed runtime is unavailable without creating a device', async () => {
    const fixture = probeFixture({ runtimeUnavailable: true });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('failed');
    expect(summary.failure).toBe('pinned-inventory-unavailable');
    expect(summary.metadata).toMatchObject({
      host: { ProductVersion: '27.2', BuildVersion: '27C12' },
      xcode: { xcodeVersion: '27.2', xcodeBuild: '27B52' },
      simulatorSdk: { version: '27.2', build: '24B8118' },
    });
    expect(fixture.phases).toEqual([]);
    expect(fixture.commands.filter((entry) => ['create', 'shutdown', 'delete'].includes(entry.args[1]))).toEqual([]);
  });

  it('records public toolchain identity and only a boot verdict, then removes its fresh simulator', async () => {
    const fixture = probeFixture();
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('passed');
    expect(summary.scope).toBe('boot-only-not-app-qualification');
    expect(summary.ownedDeviceCreated).toBe(true);
    expect(summary.ownedDeviceDeleted).toBe(true);
    expect(fixture.phases).toEqual(['boot', 'bootstatus']);
    expect(summary.metadata).toMatchObject({
      runtime: { identifier: pinnedRuntime, version: '27.2', buildversion: '24B8118' },
      host: { ProductVersion: '27.2', BuildVersion: '27C12' },
      xcode: { xcodeVersion: '27.2', xcodeBuild: '27B52' },
      simulatorSdk: { version: '27.2', build: '24B8118' },
    });
    const cleanup = fixture.commands.filter((entry) => ['shutdown', 'delete'].includes(entry.args[1]));
    expect(cleanup.map((entry) => entry.args)).toEqual([
      ['simctl', 'shutdown', ownedUuid],
      ['simctl', 'delete', ownedUuid],
    ]);
    expect(cleanup.every((entry) => entry.timeoutMs <= 30_000)).toBe(true);
    expect(fixture.commands.some((entry) => ['install', 'launch'].includes(entry.args[1]))).toBe(false);
    const retained = readFileSync(join(fixture.evidenceDir, 'summary.json'), 'utf8');
    expect(retained).not.toContain('sentinel');
    expect(JSON.parse(retained)).toEqual(summary);
  });

  it('preserves boot failure, skips the next phase and still attempts both cleanup actions', async () => {
    const fixture = probeFixture({ failedPhase: 'boot', shutdownFails: true });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('failed');
    expect(summary.failure).toBe('boot-command-failed');
    expect(fixture.phases).toEqual(['boot']);
    expect(summary.cleanupFailures).toContain('shutdown-failed');
    expect(summary.ownedDeviceDeleted).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('sentinel');
  });

  it('never boots or removes a UUID that existed before this attempt', async () => {
    const fixture = probeFixture({ createdReply: existingUuid.toLowerCase() });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('failed');
    expect(fixture.phases).toEqual([]);
    expect(
      fixture.commands
        .filter((entry) => ['shutdown', 'delete'].includes(entry.args[1]))
        .every((entry) => entry.args[2].toUpperCase() !== existingUuid),
    ).toBe(true);
  });

  it('cleans an exactly reconciled task device when the create reply was lost', async () => {
    const fixture = probeFixture({ createFails: true });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('failed');
    expect(fixture.phases).toEqual([]);
    expect(summary.ownedDeviceDeleted).toBe(true);
    const deleted = fixture.commands.find((entry) => entry.args[1] === 'delete');
    expect(deleted?.args).toEqual(['simctl', 'delete', ownedUuid]);
    expect(JSON.stringify(summary)).not.toContain('private-create-sentinel');
  });

  it.each(['name', 'type', 'runtime'] as const)(
    'refuses cleanup when create-reply reconciliation cannot prove the exact %s',
    async (unprovenDevice) => {
      const fixture = probeFixture({ createFails: true, unprovenDevice });
      const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
      expect(summary.status).toBe('failed');
      expect(summary.cleanupFailures.length).toBeGreaterThan(0);
      expect(fixture.phases).toEqual([]);
      expect(fixture.commands.filter((entry) => ['shutdown', 'delete'].includes(entry.args[1]))).toEqual([]);
    },
  );

  it('reports unresolved cleanup when creation succeeded but ownership inventory is unavailable', async () => {
    const fixture = probeFixture({ postCreateInventoryFails: true });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('failed');
    expect(summary.cleanupFailures.length).toBeGreaterThan(0);
    expect(fixture.phases).toEqual([]);
    expect(fixture.commands.filter((entry) => ['shutdown', 'delete'].includes(entry.args[1]))).toEqual([]);
    expect(JSON.stringify(summary)).not.toContain('private-inventory-sentinel');
  });

  it('attempts owned cleanup even when evidence writes fail after creation', async () => {
    const fixture = probeFixture({ evidenceWriteFails: true });
    const summary = await runIosBootProbe({ evidenceDir: fixture.evidenceDir }, fixture);
    expect(summary.status).toBe('failed');
    expect(fixture.phases).toEqual([]);
    expect(
      fixture.commands.filter((entry) => ['shutdown', 'delete'].includes(entry.args[1])).map((entry) => entry.args),
    ).toEqual([
      ['simctl', 'shutdown', ownedUuid],
      ['simctl', 'delete', ownedUuid],
    ]);
  });
});
