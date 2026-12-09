import {
  spawn,
  fork,
  spawnSync,
  type ChildProcess,
  type SpawnSyncOptionsWithStringEncoding,
  type SpawnSyncReturns,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, statfsSync, writeFileSync } from 'node:fs';
import { arch, constants, cpus, freemem, loadavg, platform, totalmem } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

export const bootProbeLimits = Object.freeze({
  outerMs: 600_000,
  bootMs: 120_000,
  bootstatusMs: 180_000,
  workerGraceMs: 15_000,
  observerMs: 1_000,
  psMs: 2_000,
  joinMs: 5_000,
  cleanupMs: 30_000,
});
export const pinnedRuntime = 'com.apple.CoreSimulator.SimRuntime.iOS-27-2';
export const pinnedDeviceType = 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro';
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const knownSignals = new Set(Object.keys(constants.signals));
const knownErrorCodes = new Set([...Object.keys(constants.errno), 'UNKNOWN']);
const evidenceErrorCodes = new Set([...knownErrorCodes, 'STDIO_READ_FAILED', 'CHILD_CLOSE_UNJOINED']);
export type BootPhase = 'boot' | 'bootstatus';
export interface BootProbeOptions {
  evidenceDir: string;
}
export interface CommandOutcome {
  exitCode: number | null;
  signal: string | null;
  errorCode: string | null;
  timedOut: boolean;
  durationMs: number;
  stdoutBytes: number;
  stderrBytes: number;
  pid: number | null;
}
export type SyncRunner = (
  command: string,
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => SpawnSyncReturns<string>;
export interface AsyncCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  errorCode: string | null;
  timedOut?: boolean;
  stdioForcedClosed?: boolean;
  childExited?: boolean;
  childClosed?: boolean;
}
export interface AsyncOutcomeEvidence {
  budgetMs: number | null;
  elapsedMs: number | null;
  exitCode: number | null;
  signal: string | null;
  errorCode: string | null;
  timedOut: boolean | null;
  stdioForcedClosed: boolean | null;
  childExited: boolean | null;
  childClosed: boolean | null;
  stdoutBytes: number | null;
  stderrBytes: number | null;
}
export type ProcessParseCategory = 'missing-newline' | 'invalid-row' | 'empty-table' | 'unknown';
export interface ProcessReadFailure extends AsyncOutcomeEvidence {
  stage: 'observe' | 'validate-owned' | 'verify-closed';
  category: 'command-failed' | 'parse-failed' | 'run-threw';
  parseCategory: ProcessParseCategory;
}
export interface CleanupOutcomeEvidence extends AsyncOutcomeEvidence {
  action: 'shutdown' | 'delete';
}
export type AsyncRunner = (command: string, args: string[], timeoutMs: number) => Promise<AsyncCommandResult>;
export interface PinnedInventory {
  runtime: { identifier: string; version: string; buildversion: string };
  deviceType: { identifier: string };
  existingUuids: Set<string>;
}
export interface OwnedProcessState {
  pid: number;
  parentPid: number;
  birth: string;
  state: string;
  command: 'worker' | 'xcrun' | 'simctl' | 'other-owned';
}
export interface ObserverDependencies {
  createWorker: () => ChildProcess;
  run: AsyncRunner;
  now: () => number;
  persistIntent: (phase: BootPhase) => void;
  resourceSnapshot: () => Record<string, number | number[]>;
  guardMs: number;
  observerMs: number;
  joinMs: number;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  signal?: AbortSignal;
}
export interface WorkerObservation {
  elapsedMs: number;
  resources: Record<string, number | number[]>;
  processes: OwnedProcessState[];
}
export interface ObservedWorkerResult {
  phase: BootPhase;
  outcome: CommandOutcome | null;
  failure: string | null;
  forcedTermination: boolean;
  workerExitCode: number | null;
  workerSignal: string | null;
  workerClosed: boolean;
  ownedProcessesClosed: boolean;
  observations: WorkerObservation[];
  processReadFailures: ProcessReadFailure[];
}
export interface BootProbeSummary {
  status: 'passed' | 'failed';
  scope: 'boot-only-not-app-qualification';
  failure: string | null;
  cleanupFailures: string[];
  cleanupOutcomes: CleanupOutcomeEvidence[];
  ownedDeviceCreated: boolean;
  ownedDeviceDeleted: boolean;
  metadata: Record<string, unknown>;
  commands: ObservedWorkerResult[];
  elapsedMs: number;
}
export interface BootProbeDependencies {
  run: AsyncRunner;
  now: () => number;
  runWorker: (phase: BootPhase, uuid: string, signal: AbortSignal) => Promise<ObservedWorkerResult>;
}

function object(candidate: unknown): Record<string, unknown> {
  if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new Error('invalid-inventory');
  }
  return candidate as Record<string, unknown>;
}
function version(candidate: unknown): string {
  if (typeof candidate !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){1,3}$/.test(candidate)) {
    throw new Error('invalid-metadata');
  }
  return candidate;
}
function buildVersion(candidate: unknown): string {
  if (typeof candidate !== 'string' || !/^\d{1,3}[A-Z]\d{1,7}[a-z]?$/.test(candidate)) {
    throw new Error('invalid-metadata');
  }
  return candidate;
}
function evidenceField(candidate: unknown, field: string): unknown {
  if (candidate === null || (typeof candidate !== 'object' && typeof candidate !== 'function')) {
    return undefined;
  }
  try {
    const descriptor = Object.getOwnPropertyDescriptor(candidate, field);
    if (descriptor && 'value' in descriptor) {
      return descriptor.value;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
export function projectAsyncOutcomeEvidence(
  candidate: unknown,
  budgetMs: number,
  elapsedMs: number,
): AsyncOutcomeEvidence {
  const finite = (value: unknown): number | null => {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return value;
    }
    return null;
  };
  const flag = (field: string): boolean | null => {
    const value = evidenceField(candidate, field);
    if (typeof value === 'boolean') {
      return value;
    }
    return null;
  };
  const code = (field: string, allowlist: Set<string>): string | null => {
    const value = evidenceField(candidate, field);
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value === 'string' && allowlist.has(value)) {
      return value;
    }
    return 'UNKNOWN';
  };
  const bytes = (field: string): number | null => {
    const value = evidenceField(candidate, field);
    if (typeof value === 'string') {
      return Buffer.byteLength(value);
    }
    return null;
  };
  const exitCode = evidenceField(candidate, 'exitCode');
  let safeExitCode: number | null = null;
  if (typeof exitCode === 'number' && Number.isSafeInteger(exitCode)) {
    safeExitCode = exitCode;
  }
  return {
    budgetMs: finite(budgetMs),
    elapsedMs: finite(elapsedMs),
    exitCode: safeExitCode,
    signal: code('signal', knownSignals),
    errorCode: code('errorCode', evidenceErrorCodes),
    timedOut: flag('timedOut'),
    stdioForcedClosed: flag('stdioForcedClosed'),
    childExited: flag('childExited'),
    childClosed: flag('childClosed'),
    stdoutBytes: bytes('stdout'),
    stderrBytes: bytes('stderr'),
  };
}
export function parseBootProbeArgs(args: readonly string[]): BootProbeOptions {
  if (args.length !== 2 || args[0] !== '--evidence-dir' || !args[1] || args[1].startsWith('--')) {
    throw new Error('invalid-arguments');
  }
  return { evidenceDir: resolve(args[1]) };
}
export function selectPinnedInventory(candidate: unknown): PinnedInventory {
  const inventory = object(candidate);
  if (!Array.isArray(inventory.runtimes) || !Array.isArray(inventory.devicetypes)) {
    throw new Error('invalid-inventory');
  }
  const runtimes = inventory.runtimes
    .map(object)
    .filter((runtime) => runtime.identifier === pinnedRuntime && runtime.isAvailable === true);
  const types = inventory.devicetypes.map(object).filter((type) => type.identifier === pinnedDeviceType);
  if (runtimes.length !== 1 || types.length !== 1) {
    throw new Error('pinned-inventory-unavailable');
  }
  const existingUuids = new Set<string>();
  for (const devices of Object.values(object(inventory.devices))) {
    if (!Array.isArray(devices)) {
      throw new Error('invalid-inventory');
    }
    for (const device of devices) {
      const uuid = object(device).udid;
      if (typeof uuid !== 'string' || !uuidPattern.test(uuid)) {
        throw new Error('invalid-inventory');
      }
      existingUuids.add(uuid.toUpperCase());
    }
  }
  return {
    runtime: {
      identifier: pinnedRuntime,
      version: version(runtimes[0].version),
      buildversion: buildVersion(runtimes[0].buildversion),
    },
    deviceType: { identifier: pinnedDeviceType },
    existingUuids,
  };
}
export function executeBootCommand(
  phase: BootPhase,
  uuid: string,
  run: SyncRunner = spawnSync,
  now = () => performance.now(),
): CommandOutcome {
  if ((phase !== 'boot' && phase !== 'bootstatus') || !uuidPattern.test(uuid)) {
    throw new Error('invalid-worker-command');
  }
  const args = ['simctl', phase, uuid];
  if (phase === 'bootstatus') {
    args.push('-b');
  }
  const started = now();
  const timeout = bootProbeLimits.bootMs;
  let timeoutMs: number = timeout;
  if (phase === 'bootstatus') {
    timeoutMs = bootProbeLimits.bootstatusMs;
  }
  const result = run('xcrun', args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 8 * 1024 * 1024,
  });
  let errorCode: string | null = null;
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    errorCode = 'UNKNOWN';
    if (typeof code === 'string' && knownErrorCodes.has(code)) {
      errorCode = code;
    }
  }
  let signal: string | null = result.signal;
  if (signal !== null && !knownSignals.has(signal)) {
    signal = 'UNKNOWN';
  }
  return {
    exitCode: result.status,
    signal,
    errorCode,
    timedOut: errorCode === 'ETIMEDOUT',
    durationMs: now() - started,
    stdoutBytes: Buffer.byteLength(result.stdout ?? ''),
    stderrBytes: Buffer.byteLength(result.stderr ?? ''),
    pid: result.pid || null,
  };
}

export const runProbeCommand: AsyncRunner = (command, args, timeoutMs) =>
  new Promise((done) => {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      done({
        stdout: '',
        stderr: '',
        exitCode: null,
        signal: null,
        errorCode: 'EINVAL',
        childClosed: true,
        childExited: false,
      });
      return;
    }
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const joinBudgetMs = Math.min(bootProbeLimits.joinMs, timeoutMs / 4);
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let exitCode: number | null = null;
    let signal: string | null = null;
    let errorCode: string | null = null;
    let timedOut = false;
    let stdioForcedClosed = false;
    let childExited = false;
    let childClosed = false;
    let settled = false;
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      clearTimeout(joinTimer);
      done({
        stdout: stdout.toString('utf8'),
        stderr: stderr.toString('utf8'),
        exitCode,
        signal,
        errorCode,
        timedOut,
        stdioForcedClosed,
        childExited,
        childClosed,
      });
    };
    const stop = (category: string) => {
      if (settled) {
        return;
      }
      errorCode ??= category;
      for (const stream of [child.stdout, child.stderr]) {
        if (stream && !stream.readableEnded && !stream.destroyed) {
          stdioForcedClosed = true;
          stream.destroy();
        }
      }
      if (!childExited && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      if (!joinTimer) {
        joinTimer = setTimeout(() => {
          errorCode ??= 'CHILD_CLOSE_UNJOINED';
          if (!childClosed) {
            child.unref();
          }
          finish();
        }, joinBudgetMs);
      }
    };
    const deadline = setTimeout(() => {
      timedOut = true;
      stop('ETIMEDOUT');
    }, timeoutMs - joinBudgetMs);
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      if (stdout.length + chunk.length > 1024 * 1024) {
        stop('ENOBUFS');
        return;
      }
      stdout = Buffer.concat([stdout, chunk]);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      if (stderr.length + chunk.length > 1024 * 1024) {
        stop('ENOBUFS');
        return;
      }
      stderr = Buffer.concat([stderr, chunk]);
    });
    child.stdout.on('error', () => {
      stop('STDIO_READ_FAILED');
    });
    child.stderr.on('error', () => {
      stop('STDIO_READ_FAILED');
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      let category = 'UNKNOWN';
      if (error.code && knownErrorCodes.has(error.code)) {
        category = error.code;
      }
      stop(category);
    });
    child.once('exit', (code, exitSignal) => {
      childExited = true;
      exitCode = code;
      signal = exitSignal;
    });
    child.once('close', () => {
      childClosed = true;
      finish();
    });
  });

class ProcessTableParseError extends Error {
  readonly parseCategory: ProcessParseCategory;
  constructor(parseCategory: ProcessParseCategory) {
    super('invalid-process-observation');
    this.parseCategory = parseCategory;
  }
}
function processTable(stdout: string): Map<number, OwnedProcessState> {
  if (stdout.length === 0) {
    throw new ProcessTableParseError('empty-table');
  }
  if (!stdout.endsWith('\n')) {
    throw new ProcessTableParseError('missing-newline');
  }
  const rows = new Map<number, OwnedProcessState>();
  for (const line of stdout.split('\n')) {
    const fields = line.trim().split(/\s+/);
    const pid = Number(fields[0]);
    const parentPid = Number(fields[1]);
    if (!line.trim()) {
      continue;
    }
    if (
      fields.length < 9 ||
      !Number.isSafeInteger(pid) ||
      pid < 1 ||
      !Number.isSafeInteger(parentPid) ||
      parentPid < 0 ||
      !/^\d{4}$/.test(fields[6])
    ) {
      throw new ProcessTableParseError('invalid-row');
    }
    const name = basename(fields.slice(8).join(' '));
    let command: OwnedProcessState['command'] = 'other-owned';
    if (name === 'xcrun' || name === 'simctl') {
      command = name;
    }
    rows.set(pid, { pid, parentPid, birth: fields.slice(2, 7).join(' '), state: fields[7].slice(0, 1), command });
  }
  if (rows.size === 0) {
    throw new ProcessTableParseError('empty-table');
  }
  return rows;
}
function commandSucceeded(result: AsyncCommandResult): boolean {
  return result.exitCode === 0 && result.signal === null && result.errorCode === null;
}
function outcomeValid(candidate: unknown): candidate is CommandOutcome {
  if (candidate === null || typeof candidate !== 'object') {
    return false;
  }
  const result = candidate as Record<string, unknown>;
  return (
    (result.exitCode === null || Number.isInteger(result.exitCode)) &&
    (result.signal === null || (typeof result.signal === 'string' && knownSignals.has(result.signal))) &&
    (result.errorCode === null || (typeof result.errorCode === 'string' && knownErrorCodes.has(result.errorCode))) &&
    result.timedOut === (result.errorCode === 'ETIMEDOUT') &&
    ['durationMs', 'stdoutBytes', 'stderrBytes'].every(
      (key) => typeof result[key] === 'number' && Number.isFinite(result[key]) && Number(result[key]) >= 0,
    ) &&
    (result.pid === null || (Number.isSafeInteger(result.pid) && Number(result.pid) > 0))
  );
}
function projectOutcome(result: CommandOutcome): CommandOutcome {
  return {
    exitCode: result.exitCode,
    signal: result.signal,
    errorCode: result.errorCode,
    timedOut: result.timedOut,
    durationMs: result.durationMs,
    stdoutBytes: result.stdoutBytes,
    stderrBytes: result.stderrBytes,
    pid: result.pid,
  };
}

/** Only the factory is injected; production and tests share this ownership/observer implementation. */
export async function runObservedBootWorker(
  phase: BootPhase,
  uuid: string,
  dependencies: ObserverDependencies,
): Promise<ObservedWorkerResult> {
  if (
    !uuidPattern.test(uuid) ||
    !['boot', 'bootstatus'].includes(phase) ||
    ![dependencies.guardMs, dependencies.observerMs, dependencies.joinMs].every(
      (duration) => Number.isFinite(duration) && duration > 0,
    )
  ) {
    throw new Error('invalid-observer-options');
  }
  const started = dependencies.now();
  const result: ObservedWorkerResult = {
    phase,
    outcome: null,
    failure: null,
    forcedTermination: false,
    workerExitCode: null,
    workerSignal: null,
    workerClosed: false,
    ownedProcessesClosed: false,
    observations: [],
    processReadFailures: [],
  };
  if (dependencies.signal?.aborted) {
    result.failure = 'cancelled-before-worker';
    result.ownedProcessesClosed = true;
    return result;
  }
  const child = dependencies.createWorker();
  const identities = new Map<number, OwnedProcessState>();
  let stopping = false;
  let exited = false;
  let intent = false;
  let acknowledged = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = Promise.resolve();
  let finish!: () => void;
  const finished = new Promise<void>((done) => {
    finish = done;
  });
  let closed!: () => void;
  const closePromise = new Promise<void>((done) => {
    closed = done;
  });
  const fail = (category: string) => {
    result.failure ??= category;
    finish();
  };
  const readProcesses = async (stage: ProcessReadFailure['stage']) => {
    const startedAt = dependencies.now();
    let listing: AsyncCommandResult;
    try {
      listing = await dependencies.run('ps', ['-axo', 'pid=,ppid=,lstart=,stat=,comm='], bootProbeLimits.psMs);
    } catch (error) {
      result.processReadFailures.push({
        stage,
        category: 'run-threw',
        parseCategory: 'unknown',
        ...projectAsyncOutcomeEvidence(
          { errorCode: evidenceField(error, 'code') },
          bootProbeLimits.psMs,
          dependencies.now() - startedAt,
        ),
      });
      throw error;
    }
    const elapsedMs = dependencies.now() - startedAt;
    if (!commandSucceeded(listing)) {
      result.processReadFailures.push({
        stage,
        category: 'command-failed',
        parseCategory: 'unknown',
        ...projectAsyncOutcomeEvidence(listing, bootProbeLimits.psMs, elapsedMs),
      });
      throw new Error('process-observation-unavailable');
    }
    try {
      return processTable(listing.stdout);
    } catch (error) {
      let parseCategory: ProcessParseCategory = 'unknown';
      if (error instanceof ProcessTableParseError) {
        parseCategory = error.parseCategory;
      }
      result.processReadFailures.push({
        stage,
        category: 'parse-failed',
        parseCategory,
        ...projectAsyncOutcomeEvidence(listing, bootProbeLimits.psMs, elapsedMs),
      });
      throw error;
    }
  };
  const acknowledge = () => {
    if (
      !intent ||
      acknowledged ||
      stopping ||
      dependencies.signal?.aborted ||
      !child.connected ||
      !child.pid ||
      !identities.has(child.pid)
    ) {
      return;
    }
    dependencies.persistIntent(phase);
    if (stopping || dependencies.signal?.aborted || !child.connected) {
      return;
    }
    acknowledged = true;
    child.send({ kind: 'ack' }, (error) => {
      if (error) {
        fail('ipc-send-failed');
      }
    });
  };
  const sample = async () => {
    const rows = await readProcesses('observe');
    const owned = new Set<number>();
    if (child.pid) {
      const worker = rows.get(child.pid);
      const prior = identities.get(child.pid);
      if (
        worker &&
        !exited &&
        child.exitCode === null &&
        child.signalCode === null &&
        worker.parentPid === process.pid &&
        (!prior || prior.birth === worker.birth)
      ) {
        worker.command = 'worker';
        identities.set(worker.pid, worker);
        owned.add(worker.pid);
      }
    }
    for (let pass = 0; pass < rows.size; pass += 1) {
      let changed = false;
      for (const row of rows.values()) {
        if (!owned.has(row.pid) && owned.has(row.parentPid)) {
          owned.add(row.pid);
          identities.set(row.pid, row);
          changed = true;
        }
      }
      if (!changed) {
        break;
      }
    }
    result.observations.push({
      elapsedMs: dependencies.now() - started,
      resources: dependencies.resourceSnapshot(),
      processes: [...owned].map((pid) => rows.get(pid)!),
    });
    acknowledge();
  };
  const schedule = () => {
    if (stopping) {
      return;
    }
    inFlight = sample()
      .catch(() => {
        fail('process-observation-failed');
      })
      .then(() => {
        if (!stopping) {
          timer = setTimeout(schedule, dependencies.observerMs);
        }
      });
  };
  const onMessage = (message: unknown) => {
    if (stopping || dependencies.signal?.aborted) {
      return;
    }
    if (message === null || typeof message !== 'object' || Array.isArray(message)) {
      fail('invalid-worker-protocol');
      return;
    }
    const payload = message as Record<string, unknown>;
    if (payload.kind === 'intent' && payload.phase === phase && payload.uuid === uuid && !intent) {
      intent = true;
      try {
        acknowledge();
      } catch {
        fail('intent-persistence-failed');
      }
      return;
    }
    if (
      payload.kind === 'result' &&
      payload.phase === phase &&
      acknowledged &&
      result.outcome === null &&
      outcomeValid(payload.outcome)
    ) {
      result.outcome = projectOutcome(payload.outcome);
      return;
    }
    fail('invalid-worker-protocol');
  };
  child.on('message', onMessage);
  child.once('error', () => {
    fail('worker-error');
  });
  child.once('exit', (code, signal) => {
    exited = true;
    result.workerExitCode = code;
    result.workerSignal = signal;
  });
  child.once('close', () => {
    result.workerClosed = true;
    closed();
    finish();
  });
  child.once('disconnect', () => {
    if (result.outcome === null) {
      fail('worker-disconnected');
    }
  });
  const cancel = () => {
    fail('cancelled');
  };
  dependencies.signal?.addEventListener('abort', cancel, { once: true });
  const guard = setTimeout(() => {
    fail('worker-guard-timeout');
  }, dependencies.guardMs);
  schedule();
  await finished;
  stopping = true;
  clearTimeout(guard);
  clearTimeout(timer);
  dependencies.signal?.removeEventListener('abort', cancel);
  await inFlight;
  const workerJoinDeadline = dependencies.now() + dependencies.joinMs;
  const waitForWorkerClose = async (budgetMs: number) => {
    if (result.workerClosed || budgetMs <= 0) {
      return;
    }
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      closePromise,
      new Promise<void>((done) => {
        joinTimer = setTimeout(done, budgetMs);
      }),
    ]);
    clearTimeout(joinTimer);
  };
  if (!acknowledged && !result.workerClosed && !exited && child.connected) {
    try {
      child.send({ kind: 'cancel' }, (error) => {
        if (error) {
          result.failure ??= 'cancel-send-failed';
        }
      });
      await waitForWorkerClose(Math.min(dependencies.joinMs / 2, workerJoinDeadline - dependencies.now()));
    } catch {
      result.failure ??= 'cancel-send-failed';
    }
  }
  {
    try {
      const rows = await readProcesses('validate-owned');
      // A reparented process is still owned only when its captured birth matches and its captured parent is gone.
      for (const identity of [...identities.values()].reverse()) {
        if (identity.pid === child.pid) {
          continue;
        }
        const current = rows.get(identity.pid);
        const parent = rows.get(identity.parentPid);
        const capturedParent = identities.get(identity.parentPid);
        const sameParent = current?.parentPid === identity.parentPid;
        const orphaned =
          (current?.parentPid === 1 || current?.parentPid === process.pid) &&
          (!parent || parent.birth !== capturedParent?.birth);
        if (current?.birth === identity.birth && (sameParent || orphaned) && current.state !== 'Z') {
          if (current.command !== 'xcrun' && current.command !== 'simctl') {
            result.failure ??= 'unresolved-noncommand-descendant';
            continue;
          }
          result.forcedTermination = true;
          result.failure ??= 'forced-command-termination';
          try {
            if (dependencies.kill) {
              dependencies.kill(identity.pid, 'SIGKILL');
            } else {
              process.kill(identity.pid, 'SIGKILL');
            }
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
              result.failure ??= 'owned-command-kill-failed';
            }
          }
        }
      }
    } catch {
      result.failure ??= 'owned-command-validation-failed';
    }
    if (!result.workerClosed && !exited && child.exitCode === null && child.signalCode === null) {
      result.forcedTermination = true;
      result.failure ??= 'forced-worker-termination';
      child.kill('SIGKILL');
    }
    await waitForWorkerClose(workerJoinDeadline - dependencies.now());
  }
  child.removeListener('message', onMessage);
  if (child.connected) {
    child.disconnect();
  }
  if (!result.workerClosed) {
    child.unref();
  }
  try {
    const joinDeadline = dependencies.now() + dependencies.joinMs;
    do {
      const rows = await readProcesses('verify-closed');
      result.ownedProcessesClosed = [...identities.values()].every((identity) => {
        const current = rows.get(identity.pid);
        return !current || current.birth !== identity.birth;
      });
      if (result.ownedProcessesClosed || dependencies.now() >= joinDeadline) {
        break;
      }
      await new Promise<void>((done) => {
        setTimeout(done, 50);
      });
    } while (dependencies.now() < joinDeadline);
  } catch {
    result.failure ??= 'final-process-observation-failed';
  }
  if (!result.workerClosed || !result.ownedProcessesClosed) {
    result.failure ??= 'owned-processes-unjoined';
  }
  if (!result.outcome || result.workerExitCode !== 0 || result.workerSignal !== null) {
    result.failure ??= 'worker-did-not-complete';
  }
  return result;
}

export async function runBootProbeWorker(phase: BootPhase, uuid: string): Promise<void> {
  if (!process.send || !process.connected || !uuidPattern.test(uuid) || !['boot', 'bootstatus'].includes(phase)) {
    throw new Error('worker-requires-parent');
  }
  await new Promise<void>((done) => {
    let claimed = false;
    const stop = () => {
      if (!claimed) {
        claimed = true;
        clearTimeout(timer);
        process.removeListener('message', onMessage);
        process.removeListener('disconnect', stop);
        if (process.connected) {
          process.disconnect?.();
        }
        done();
      }
    };
    const onMessage = (message: unknown) => {
      if (claimed || !process.connected || message === null || typeof message !== 'object') {
        return;
      }
      const kind = (message as Record<string, unknown>).kind;
      if (kind === 'cancel') {
        stop();
        return;
      }
      if (kind !== 'ack') {
        return;
      }
      claimed = true;
      clearTimeout(timer);
      process.removeListener('message', onMessage);
      process.removeListener('disconnect', stop);
      const outcome = executeBootCommand(phase, uuid);
      if (process.send && process.connected) {
        process.send({ kind: 'result', phase, outcome }, () => {
          if (process.connected) {
            process.disconnect?.();
          }
          done();
        });
      } else {
        done();
      }
    };
    const timer = setTimeout(stop, 10_000);
    process.once('disconnect', stop);
    process.on('message', onMessage);
    process.send!({ kind: 'intent', phase, uuid }, (error) => {
      if (error) {
        stop();
      }
    });
  });
  if (process.connected) {
    process.disconnect?.();
  }
}

function snapshotResources(evidenceDir: string): Record<string, number | number[]> {
  const disk = statfsSync(evidenceDir);
  return {
    freeMemoryBytes: freemem(),
    totalMemoryBytes: totalmem(),
    loadAverages: loadavg(),
    diskAvailableBytes: disk.bavail * disk.bsize,
  };
}
function safeToolchain(stdout: string): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (const line of stdout.split('\n')) {
    if (/^ProductName:\s*macOS$/.test(line)) {
      metadata.ProductName = 'macOS';
    }
    const productVersion = /^ProductVersion:\s*(\d{1,3}(?:\.\d{1,3}){1,3})$/.exec(line);
    if (productVersion) {
      metadata.ProductVersion = productVersion[1];
    }
    const hostBuild = /^BuildVersion:\s*(\d{1,3}[A-Z]\d{1,7}[a-z]?)$/.exec(line);
    if (hostBuild) {
      metadata.BuildVersion = hostBuild[1];
    }
    const xcode = /^Xcode ([0-9.]+)$/.exec(line);
    if (xcode) {
      metadata.xcodeVersion = xcode[1];
    }
    const build = /^Build version (\d{1,3}[A-Z]\d{1,7}[a-z]?)$/.exec(line);
    if (build) {
      metadata.xcodeBuild = build[1];
    }
  }
  return metadata;
}
function ownsCreatedDevice(candidate: unknown, uuid: string, name: string): boolean {
  const inventory = object(candidate);
  const devices = object(inventory.devices)[pinnedRuntime];
  if (!Array.isArray(devices)) {
    return false;
  }
  return (
    devices
      .map(object)
      .filter(
        (device) =>
          device.udid === uuid &&
          device.name === name &&
          device.deviceTypeIdentifier === pinnedDeviceType &&
          device.isAvailable === true,
      ).length === 1
  );
}
function recoverCreatedDevice(candidate: unknown, name: string, preexisting: Set<string>): string | null {
  const devices = object(object(candidate).devices)[pinnedRuntime];
  if (!Array.isArray(devices)) {
    throw new Error('creation-reconciliation-failed');
  }
  const matches = devices
    .map(object)
    .filter(
      (device) =>
        device.name === name &&
        device.deviceTypeIdentifier === pinnedDeviceType &&
        typeof device.udid === 'string' &&
        uuidPattern.test(device.udid) &&
        !preexisting.has(device.udid.toUpperCase()),
    );
  if (matches.length !== 1) {
    return null;
  }
  return matches[0].udid as string;
}

export async function runIosBootProbe(
  options: BootProbeOptions,
  overrides: Partial<BootProbeDependencies> = {},
): Promise<BootProbeSummary> {
  mkdirSync(options.evidenceDir, { recursive: true });
  const summaryPath = join(options.evidenceDir, 'summary.json');
  const write = (): boolean => {
    try {
      writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
      return true;
    } catch {
      summary.status = 'failed';
      summary.failure ??= 'evidence-write-failed';
      return false;
    }
  };
  const now = overrides.now ?? (() => performance.now());
  const run = overrides.run ?? runProbeCommand;
  const started = now();
  const finalDeadline = started + bootProbeLimits.outerMs;
  const controller = new AbortController();
  const operationTimer = setTimeout(() => {
    controller.abort();
  }, bootProbeLimits.outerMs - 90_000);
  const summary: BootProbeSummary = {
    status: 'failed',
    scope: 'boot-only-not-app-qualification',
    failure: null,
    cleanupFailures: [],
    cleanupOutcomes: [],
    ownedDeviceCreated: false,
    ownedDeviceDeleted: false,
    metadata: { platform: platform(), architecture: arch(), nodeVersion: process.version, cpuCount: cpus().length },
    commands: [],
    elapsedMs: 0,
  };
  let ownedUuid: string | null = null;
  let createAttempted = false;
  let preexistingUuids = new Set<string>();
  const ownedName = `Boardsesh boot probe ${randomUUID()}`;
  const checked = async (command: string, args: string[], timeoutMs: number) => {
    if (controller.signal.aborted || now() >= finalDeadline - 90_000) {
      throw new Error('operation-deadline');
    }
    const outcome = await run(command, args, timeoutMs);
    if (!commandSucceeded(outcome)) {
      throw new Error('setup-command-failed');
    }
    return outcome.stdout;
  };
  const defaultWorker = (phase: BootPhase, uuid: string, signal: AbortSignal) => {
    let phaseBudget: number = bootProbeLimits.bootMs;
    if (phase === 'bootstatus') {
      phaseBudget = bootProbeLimits.bootstatusMs;
    }
    return runObservedBootWorker(phase, uuid, {
      createWorker: () =>
        fork(resolve(import.meta.dirname, '../ios-simulator-boot-probe.ts'), ['--worker', phase, uuid], {
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        }),
      run,
      now,
      persistIntent: (intentPhase) => {
        summary.metadata.pendingCommand = intentPhase;
        if (!write()) {
          throw new Error('intent-persistence-failed');
        }
      },
      resourceSnapshot: () => snapshotResources(options.evidenceDir),
      guardMs: phaseBudget + bootProbeLimits.workerGraceMs,
      observerMs: bootProbeLimits.observerMs,
      joinMs: bootProbeLimits.joinMs,
      signal,
    });
  };
  const runWorker = overrides.runWorker ?? defaultWorker;
  try {
    const host = safeToolchain(await checked('sw_vers', [], 15_000));
    const xcode = safeToolchain(await checked('xcodebuild', ['-version'], 15_000));
    if (!host.ProductName || !host.ProductVersion || !host.BuildVersion || !xcode.xcodeVersion || !xcode.xcodeBuild) {
      throw new Error('invalid-metadata');
    }
    summary.metadata.host = host;
    summary.metadata.xcode = xcode;
    const sdkVersion = (await checked('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version'], 15_000)).trim();
    const sdkBuild = (await checked('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-build-version'], 15_000)).trim();
    summary.metadata.simulatorSdk = { version: version(sdkVersion), build: buildVersion(sdkBuild) };
    const inventory = selectPinnedInventory(
      JSON.parse(await checked('xcrun', ['simctl', 'list', '--json'], 15_000)) as unknown,
    );
    preexistingUuids = inventory.existingUuids;
    summary.metadata.runtime = inventory.runtime;
    summary.metadata.deviceType = inventory.deviceType;
    summary.metadata.createIntent = true;
    if (!write()) {
      throw new Error('evidence-write-failed');
    }
    createAttempted = true;
    summary.metadata.createAttempted = true;
    const created = (
      await checked('xcrun', ['simctl', 'create', ownedName, pinnedDeviceType, pinnedRuntime], 30_000)
    ).trim();
    if (!uuidPattern.test(created) || inventory.existingUuids.has(created.toUpperCase())) {
      throw new Error('new-device-validation-failed');
    }
    const afterCreate = JSON.parse(await checked('xcrun', ['simctl', 'list', '--json'], 15_000)) as unknown;
    if (!ownsCreatedDevice(afterCreate, created, ownedName)) {
      throw new Error('new-device-validation-failed');
    }
    ownedUuid = created;
    summary.ownedDeviceCreated = true;
    if (!write()) {
      throw new Error('evidence-write-failed');
    }
    for (const phase of ['boot', 'bootstatus'] as const) {
      if (controller.signal.aborted) {
        throw new Error('operation-deadline');
      }
      const observed = await runWorker(phase, ownedUuid, controller.signal);
      summary.commands.push(observed);
      delete summary.metadata.pendingCommand;
      if (!write()) {
        throw new Error('evidence-write-failed');
      }
      if (
        observed.failure ||
        !observed.outcome ||
        observed.outcome.exitCode !== 0 ||
        observed.outcome.signal !== null ||
        observed.outcome.errorCode !== null
      ) {
        throw new Error('boot-command-failed');
      }
    }
    if (!summary.failure) {
      summary.status = 'passed';
    }
  } catch (error) {
    if (!summary.failure) {
      summary.failure = 'probe-failed';
      const categories = new Set([
        'operation-deadline',
        'setup-command-failed',
        'new-device-validation-failed',
        'pinned-inventory-unavailable',
        'invalid-inventory',
        'invalid-metadata',
        'boot-command-failed',
        'evidence-write-failed',
      ]);
      if (error instanceof Error && categories.has(error.message)) {
        summary.failure = error.message;
      }
    }
  } finally {
    clearTimeout(operationTimer);
    // Save the original verdict before any cleanup can change the observed device state.
    write();
    if (createAttempted && !ownedUuid) {
      try {
        const remaining = finalDeadline - now();
        if (remaining > 0) {
          const outcome = await run('xcrun', ['simctl', 'list', '--json'], Math.min(15_000, remaining));
          if (commandSucceeded(outcome)) {
            ownedUuid = recoverCreatedDevice(JSON.parse(outcome.stdout) as unknown, ownedName, preexistingUuids);
          }
        }
        if (ownedUuid) {
          summary.ownedDeviceCreated = true;
          summary.metadata.creationRecovered = true;
        } else {
          summary.cleanupFailures.push('creation-outcome-unresolved');
        }
      } catch {
        summary.cleanupFailures.push('creation-outcome-unresolved');
      }
    }
    if (ownedUuid) {
      for (const action of ['shutdown', 'delete'] as const) {
        try {
          const remaining = finalDeadline - now();
          if (remaining <= 0) {
            summary.cleanupFailures.push(`${action}-deadline`);
            continue;
          }
          const budgetMs = Math.min(bootProbeLimits.cleanupMs, remaining);
          const startedAt = now();
          let outcome: AsyncCommandResult;
          try {
            outcome = await run('xcrun', ['simctl', action, ownedUuid], budgetMs);
          } catch (error) {
            summary.cleanupOutcomes.push({
              action,
              ...projectAsyncOutcomeEvidence({ errorCode: evidenceField(error, 'code') }, budgetMs, now() - startedAt),
            });
            summary.cleanupFailures.push(`${action}-failed`);
            continue;
          }
          summary.cleanupOutcomes.push({
            action,
            ...projectAsyncOutcomeEvidence(outcome, budgetMs, now() - startedAt),
          });
          if (!commandSucceeded(outcome)) {
            summary.cleanupFailures.push(`${action}-failed`);
          }
          if (action === 'delete' && commandSucceeded(outcome)) {
            summary.ownedDeviceDeleted = true;
          }
        } catch {
          summary.cleanupFailures.push(`${action}-failed`);
        }
      }
    }
    summary.elapsedMs = now() - started;
    if (
      summary.cleanupFailures.length ||
      summary.elapsedMs > bootProbeLimits.outerMs ||
      (summary.ownedDeviceCreated && !summary.ownedDeviceDeleted)
    ) {
      summary.status = 'failed';
      summary.failure ??= 'cleanup-failed';
    }
    write();
  }
  return summary;
}
