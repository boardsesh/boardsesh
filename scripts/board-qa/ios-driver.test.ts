import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BOARD_QA_RUNNER_ID, prepareBoardQaIosLaunch, stageBoardQaIosDriver } from '../board-qa-ios-driver';
import { IOS_UI_RUNNER_ID, IOS_UI_SOURCE_COMMIT, stageIosUiDriver } from '../mobile-profile-ios-driver';
import { IosDriver } from './drivers';
import { Evidence } from './evidence';

const git = vi.hoisted(() => ({ dirty: false, calls: [] as string[] }));
vi.mock('node:child_process', async () => {
  const original = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  return {
    ...original,
    execFileSync: (...argumentsList: unknown[]) => {
      const [executable, argumentsValue] = argumentsList;
      git.calls.push(String(executable));
      if (executable === 'git') {
        const argumentsArray = argumentsValue as string[];
        if (argumentsArray[0] === 'rev-parse') {
          return 'ee71b5903bbaba4f33c150e5e7c5b059f15f6f14\n';
        }
        if (argumentsArray[0] === 'status') {
          return git.dirty ? ' M drivers/ios/WebDriverAgent/source\n' : '';
        }
        throw new Error('Unexpected git operation');
      }
      return Reflect.apply(original.execFileSync, undefined, argumentsList);
    },
  };
});

const temporaryDirectories: string[] = [];
const DEVICE = '00008110-0000000000000001';
const TEAM = 'ABCDE12345';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'boardsesh-wda-stage-test-'));
  temporaryDirectories.push(root);
  const source = join(root, 'source');
  const driver = join(source, 'drivers/ios/WebDriverAgent');
  mkdirSync(join(driver, 'WebDriverAgent.xcodeproj'), { recursive: true });
  mkdirSync(join(driver, 'WebDriverAgentLib/Commands'), { recursive: true });
  writeFileSync(
    join(driver, 'WebDriverAgent.xcodeproj/project.pbxproj'),
    'PRODUCT_BUNDLE_IDENTIFIER = com.facebook.WebDriverAgentRunner;\n',
  );
  writeFileSync(
    join(driver, 'WebDriverAgentLib/Commands/FBSessionCommands.m'),
    '@"productBundleIdentifier" : productBundleIdentifier,\n',
  );
  return { source, stage: join(root, 'stage') };
}
function writePlist(filename: string, specification: unknown): void {
  execFileSync(
    'python3',
    [
      '-c',
      'import json,plistlib,sys; plistlib.dump(json.loads(sys.argv[2]),open(sys.argv[1],"wb"))',
      filename,
      JSON.stringify(specification),
    ],
    { encoding: 'utf8' },
  );
}
function readPlist(filename: string): Record<string, unknown> {
  return JSON.parse(
    execFileSync(
      'python3',
      ['-c', 'import json,plistlib,sys; print(json.dumps(plistlib.load(open(sys.argv[1],"rb"))))', filename],
      { encoding: 'utf8' },
    ),
  ) as Record<string, unknown>;
}
beforeEach(() => {
  git.dirty = false;
  git.calls.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  temporaryDirectories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true }));
});

async function diagnosticDriver(reply: (url: URL, options?: RequestInit) => Promise<Response>) {
  const directory = mkdtempSync(join(tmpdir(), 'boardsesh-wda-request-test-'));
  temporaryDirectories.push(directory);
  const evidence = new Evidence(directory);
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, options?: RequestInit) => {
      const url = new URL(input);
      const method = options?.method ?? 'GET';
      const body = typeof options?.body === 'string' ? (JSON.parse(options.body) as unknown) : undefined;
      calls.push({ method, path: url.pathname, body });
      if (method === 'GET' && url.pathname === '/status') {
        return Response.json({
          value: {
            ready: true,
            ios: {},
            build: {
              profileRunnerBundleId: `${BOARD_QA_RUNNER_ID}.xctrunner`,
              profileRunnerPid: 42,
              profileRunnerSourceCommit: IOS_UI_SOURCE_COMMIT,
            },
          },
        });
      }
      if (method === 'POST' && url.pathname === '/session') {
        return Response.json({ value: { sessionId: 'owned-session' } });
      }
      return reply(url, options);
    }),
  );
  const driver = new IosDriver(
    {
      id: DEVICE,
      appId: 'com.boardsesh.app',
      scheme: 'com.boardsesh.app',
      email: 'qa@example.com',
      wdaUrl: 'http://127.0.0.1:8211',
      runnerBundleId: `${BOARD_QA_RUNNER_ID}.xctrunner`,
    },
    evidence,
    async (_executable, argumentsList) => {
      writeFileSync(
        argumentsList[argumentsList.indexOf('--json-output') + 1],
        JSON.stringify({
          result: {
            runningProcesses: [
              {
                processIdentifier: 42,
                executable: '/private/owned/WebDriverAgentRunner-Runner.app/WebDriverAgentRunner-Runner',
              },
            ],
          },
        }),
      );
      return '';
    },
  );
  await driver.attach();
  const flow = join(directory, 'request-contract.yaml');
  const events = () => readFileSync(join(directory, 'events.jsonl'), 'utf8');
  return { driver, evidence, calls, flow, events };
}

describe('physical iPhone request diagnostics', () => {
  it('uses the pinned W3C capability shape and records safe method/path/step timing without inputs', async () => {
    const harness = await diagnosticDriver(async () => Response.json({ value: null }));
    expect(harness.calls.find((call) => call.path === '/session')?.body).toEqual({
      capabilities: {
        alwaysMatch: {
          bundleId: 'com.boardsesh.app',
          forceAppLaunch: false,
          shouldTerminateApp: false,
          shouldWaitForQuiescence: false,
          waitForIdleTimeout: 0,
        },
      },
    });
    writeFileSync(harness.flow, 'appId: ${APP_ID}\n---\n- inputText: private-password\n');
    await harness.driver.flow(harness.flow);
    expect(harness.events()).toContain('"path":"/session/:session/wda/keys"');
    expect(harness.events()).toContain('"flow":"request-contract.yaml","step":"1","action":"inputText"');
    expect(harness.events()).toContain('"status":200');
    expect(harness.events()).not.toContain('private-password');
    expect(harness.events()).not.toContain('owned-session');
  });

  it.each([
    [
      'HTTP rejection',
      () => Promise.resolve(Response.json({ value: { message: 'private-response' } }, { status: 503 })),
      'http',
      'HttpError',
      503,
      undefined,
    ],
    [
      'stale WebDriver query',
      () =>
        Promise.resolve(
          Response.json(
            {
              value: {
                error: 'stale element reference',
                message: 'private-response',
                traceback: 'private-trace',
              },
            },
            { status: 500 },
          ),
        ),
      'webdriver',
      'WebDriverError',
      500,
      'stale element reference',
    ],
    [
      'invalid response',
      () => Promise.resolve(new Response('private-response', { status: 200 })),
      'invalid-response',
      'SyntaxError',
      200,
      undefined,
    ],
    [
      'transport rejection',
      () => Promise.reject(new TypeError('private-response')),
      'transport',
      'TypeError',
      null,
      undefined,
    ],
  ] as const)(
    'classifies %s and excludes server bodies, traces and inputs',
    async (_label, reply, kind, errorName, status, webdriverError) => {
      vi.useFakeTimers();
      const harness = await diagnosticDriver(async () => {
        vi.setSystemTime(Date.now() + 9250);
        return reply();
      });
      writeFileSync(harness.flow, 'appId: ${APP_ID}\n---\n- inputText: private-password\n');
      await expect(harness.driver.flow(harness.flow)).rejects.toMatchObject({
        kind: 'infrastructure',
        failureKind: kind,
      });
      const entries = harness
        .events()
        .trim()
        .split('\n')
        .map(
          (line) =>
            JSON.parse(line) as {
              kind: string;
              payload: Record<string, unknown>;
            },
        );
      expect(entries.at(-1)).toEqual({
        at: expect.any(String),
        kind: 'ios-request',
        payload: {
          flow: 'request-contract.yaml',
          step: '1',
          action: 'inputText',
          method: 'POST',
          path: '/session/:session/wda/keys',
          status,
          elapsedMs: 9250,
          timeoutMs: 15000,
          outcome: kind,
          errorName,
          ...(webdriverError ? { webdriverError } : {}),
        },
      });
      expect(harness.events()).not.toMatch(/private-password|private-response|private-trace/);
    },
  );

  it('reports an exhausted assertion deadline while retaining safe fetch-timeout diagnostics', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((timeoutMs) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('Private timeout detail', 'TimeoutError')), timeoutMs);
      return controller.signal;
    });
    const harness = await diagnosticDriver(
      async (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
        }),
    );
    writeFileSync(harness.flow, 'appId: ${APP_ID}\n---\n- assertVisible:\n    id: actual-control\n');
    let finished = false;
    const completed = harness.driver.flow(harness.flow).catch((error: unknown) => {
      finished = true;
      return error;
    });
    await vi.advanceTimersByTimeAsync(14999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await completed).toMatchObject({
      kind: 'infrastructure',
      message: 'Deadline exceeded: iPhone assertVisible',
    });
    expect(harness.events()).toContain(
      '"status":null,"elapsedMs":15000,"timeoutMs":15000,"outcome":"timeout","errorName":"TimeoutError"',
    );
    expect(harness.events()).not.toContain('Private timeout detail');
  });

  it('keeps a full 15-second query timeout as infrastructure when the original wait still has budget', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((timeoutMs) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
      return controller.signal;
    });
    const harness = await diagnosticDriver(
      async (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
        }),
    );
    writeFileSync(
      harness.flow,
      'appId: ${APP_ID}\n---\n- extendedWaitUntil:\n    visible:\n      id: actual-control\n    timeout: 30000\n',
    );
    const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15000);
    expect(await completed).toMatchObject({ kind: 'infrastructure', failureKind: 'timeout' });
    expect(harness.calls.filter((call) => call.path.endsWith('/elements'))).toHaveLength(1);
  });

  it.each(['visible', 'notVisible'] as const)(
    'fails the %s assertion when its clamped final query times out; it never treats a timeout as absence',
    async (condition) => {
      vi.useFakeTimers();
      const timeouts = vi.spyOn(AbortSignal, 'timeout').mockImplementation((timeoutMs) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
        return controller.signal;
      });
      const harness = await diagnosticDriver(
        async (_url, options) =>
          new Promise((resolve, reject) => {
            const reply = setTimeout(
              () => resolve(Response.json({ value: condition === 'visible' ? [] : [{ ELEMENT: 'still-present' }] })),
              490,
            );
            options?.signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(reply);
                reject(options.signal?.reason);
              },
              { once: true },
            );
          }),
      );
      writeFileSync(
        harness.flow,
        `appId: \${APP_ID}\n---\n- extendedWaitUntil:\n    ${condition}:\n      id: actual-control\n    timeout: 30000\n`,
      );
      const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(30000);
      expect(await completed).toMatchObject({ kind: 'failed', message: 'Deadline exceeded: iPhone extendedWaitUntil' });
      expect(timeouts.mock.calls.at(-1)?.[0]).toBeLessThan(490);
      expect(harness.calls.filter((call) => call.path.endsWith('/elements')).length).toBeGreaterThan(30);
      expect(harness.events()).toContain('"outcome":"timeout"');
      expect(harness.events()).not.toContain('"kind":"ios-query-retry"');
    },
  );
  it.each([
    ['http', () => Response.json({ value: null }, { status: 503 })],
    ['webdriver', () => Response.json({ value: { error: 'invalid session id' } }, { status: 404 })],
  ] as const)(
    'keeps a native %s rejection as infrastructure even at the assertion deadline',
    async (failureKind, reply) => {
      vi.useFakeTimers();
      const harness = await diagnosticDriver(async () => {
        vi.setSystemTime(Date.now() + 30000);
        return reply();
      });
      writeFileSync(
        harness.flow,
        'appId: ${APP_ID}\n---\n- extendedWaitUntil:\n    notVisible:\n      id: actual-control\n    timeout: 30000\n',
      );
      await expect(harness.driver.flow(harness.flow)).rejects.toMatchObject({ kind: 'infrastructure', failureKind });
    },
  );
});

describe('native rejection and concurrent assertion expiry', () => {
  it.each(['invalid-response', 'transport'] as const)(
    'preserves %s infrastructure failure when the timer expires concurrently',
    async (failureKind) => {
      vi.useFakeTimers();
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((timeoutMs) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
        return controller.signal;
      });
      const harness = await diagnosticDriver(async (_url, options) => {
        const waitForExpiry = async () => {
          await new Promise((resolve) => setTimeout(resolve, 15000));
          expect(options?.signal?.aborted).toBe(true);
        };
        if (failureKind === 'transport') {
          await waitForExpiry();
          throw Object.assign(new TypeError('Private connection reset detail'), { code: 'ECONNRESET' });
        }
        const response = new Response('{malformed-json');
        const parseJson = response.json.bind(response);
        vi.spyOn(response, 'json').mockImplementation(async () => {
          await waitForExpiry();
          return parseJson();
        });
        return response;
      });
      writeFileSync(harness.flow, 'appId: ${APP_ID}\n---\n- assertNotVisible:\n    id: actual-control\n');
      const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(15000);
      expect(await completed).toMatchObject({ kind: 'infrastructure', failureKind });
      expect(harness.events()).toContain(`"outcome":"${failureKind}"`);
      expect(harness.events()).not.toContain('Private connection reset detail');
      expect(harness.calls.filter((call) => call.path.endsWith('/elements'))).toHaveLength(1);
    },
  );
  it.each([
    ['http', { value: null }, 503],
    ['webdriver', { value: { error: 'invalid session id' } }, 404],
  ] as const)(
    'preserves a parsed native %s rejection when the original assertion timer actually aborts concurrently',
    async (failureKind, payload, status) => {
      vi.useFakeTimers();
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((timeoutMs) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
        return controller.signal;
      });
      const harness = await diagnosticDriver(async (_url, options) => {
        const response = Response.json(payload, { status });
        vi.spyOn(response, 'json').mockImplementation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 15000));
          expect(options?.signal?.aborted).toBe(true);
          return payload;
        });
        return response;
      });
      writeFileSync(harness.flow, 'appId: ${APP_ID}\n---\n- assertNotVisible:\n    id: actual-control\n');
      const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(15000);
      expect(await completed).toMatchObject({ kind: 'infrastructure', failureKind });
      expect(harness.events()).toContain(`"outcome":"${failureKind}"`);
    },
  );
});

describe('fresh iPhone element-query retries', () => {
  const stale = () =>
    Response.json({ value: { error: 'stale element reference', message: 'private-stale-detail' } }, { status: 404 });
  const visible = () => Response.json({ value: [{ ELEMENT: 'fresh-element' }] });
  const negative = (filename: string, timeout: number) =>
    writeFileSync(
      filename,
      `appId: \${APP_ID}\n---\n- extendedWaitUntil:\n    notVisible:\n      id: disappearing-control\n    timeout: ${timeout}\n`,
    );

  it('requires a fresh empty result after stale and clamps the retry to the original remaining deadline', async () => {
    vi.useFakeTimers();
    const timeouts = vi.spyOn(AbortSignal, 'timeout');
    let queries = 0;
    const harness = await diagnosticDriver(async () => {
      if (++queries === 1) {
        vi.setSystemTime(Date.now() + 12322);
        return stale();
      }
      return Response.json({ value: [] });
    });
    negative(harness.flow, 20000);
    const completed = harness.driver.flow(harness.flow);
    await vi.advanceTimersByTimeAsync(250);
    await completed;
    expect(queries).toBe(2);
    expect(timeouts.mock.calls.at(-1)).toEqual([7428]);
    expect(harness.events()).toContain('"kind":"ios-query-retry"');
    expect(harness.events()).not.toContain('private-stale-detail');
  });

  it('does not satisfy a negative assertion when the fresh query still finds the control', async () => {
    vi.useFakeTimers();
    let queries = 0;
    const harness = await diagnosticDriver(async () => (++queries === 1 ? stale() : visible()));
    negative(harness.flow, 1000);
    const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await completed).toMatchObject({ message: 'Deadline exceeded: iPhone extendedWaitUntil' });
    expect(queries).toBeGreaterThan(1);
  });

  it('allows a transition to remain stale longer than three attempts within its deadline', async () => {
    vi.useFakeTimers();
    let queries = 0;
    const harness = await diagnosticDriver(async () => (++queries <= 6 ? stale() : Response.json({ value: [] })));
    negative(harness.flow, 3000);
    const completed = harness.driver.flow(harness.flow);
    await vi.advanceTimersByTimeAsync(1500);
    await completed;
    expect(queries).toBe(7);
  });

  it('fails persistent stale queries as infrastructure within the assertion deadline', async () => {
    vi.useFakeTimers();
    let queries = 0;
    const harness = await diagnosticDriver(async () => {
      queries++;
      return stale();
    });
    negative(harness.flow, 30000);
    const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30000);
    expect(await completed).toMatchObject({ kind: 'infrastructure', webdriverError: 'stale element reference' });
    expect(queries).toBe(120);
  });

  it('stops a stale retry sequence at the shared assertion deadline', async () => {
    vi.useFakeTimers();
    const timeouts = vi.spyOn(AbortSignal, 'timeout');
    let queries = 0;
    const harness = await diagnosticDriver(async () => {
      queries++;
      vi.setSystemTime(Date.now() + 400);
      return stale();
    });
    negative(harness.flow, 700);
    const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(250);
    expect(await completed).toMatchObject({ kind: 'infrastructure', webdriverError: 'stale element reference' });
    expect(queries).toBe(2);
    expect(timeouts.mock.calls.at(-1)).toEqual([50]);
  });

  it('rejects even a fresh empty result received after the assertion deadline', async () => {
    vi.useFakeTimers();
    const harness = await diagnosticDriver(async () => {
      vi.setSystemTime(Date.now() + 1001);
      return Response.json({ value: [] });
    });
    negative(harness.flow, 1000);
    await expect(harness.driver.flow(harness.flow)).rejects.toThrow('Deadline exceeded');
  });

  it('never replays a stale click after finding a fresh element', async () => {
    let queries = 0,
      clicks = 0;
    const harness = await diagnosticDriver(async (url) => {
      if (url.pathname.endsWith('/elements')) {
        queries++;
        return visible();
      }
      if (url.pathname.endsWith('/click')) {
        clicks++;
        return stale();
      }
      throw new Error('Unexpected route');
    });
    writeFileSync(harness.flow, 'appId: ${APP_ID}\n---\n- tapOn:\n    id: real-control\n');
    await expect(harness.driver.flow(harness.flow)).rejects.toMatchObject({
      kind: 'infrastructure',
      webdriverError: 'stale element reference',
    });
    expect(queries).toBe(1);
    expect(clicks).toBe(1);
    expect(harness.events()).not.toContain('"kind":"ios-query-retry"');
  });

  it('rejects a late conditional empty result before any nested tap', async () => {
    vi.useFakeTimers();
    let queries = 0;
    const harness = await diagnosticDriver(async () => {
      if (++queries === 1) {
        return stale();
      }
      vi.setSystemTime(Date.now() + 15000);
      return Response.json({ value: [] });
    });
    writeFileSync(
      harness.flow,
      'appId: ${APP_ID}\n---\n- runFlow:\n    when:\n      notVisible:\n        id: disappearing-control\n    commands:\n      - tapOn:\n          id: real-control\n',
    );
    const completed = harness.driver.flow(harness.flow).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(250);
    expect(await completed).toMatchObject({
      kind: 'infrastructure',
      message: 'Deadline exceeded: iPhone element query',
    });
    expect(queries).toBe(2);
    expect(harness.calls.some((call) => call.path.endsWith('/click'))).toBe(false);
  });

  it('does not retry an invalid session response from the query endpoint', async () => {
    let queries = 0;
    const harness = await diagnosticDriver(async () => {
      queries++;
      return Response.json({ value: { error: 'invalid session id' } }, { status: 404 });
    });
    negative(harness.flow, 30000);
    await expect(harness.driver.flow(harness.flow)).rejects.toMatchObject({
      kind: 'infrastructure',
      webdriverError: 'invalid session id',
    });
    expect(queries).toBe(1);
    expect(harness.events()).not.toContain('"kind":"ios-query-retry"');
  });
});

describe('owned iPhone UI-driver staging', () => {
  it('preserves the profiling runner default and its existing handoff shape', () => {
    const { source, stage } = fixture();
    const handoff = stageIosUiDriver(source, stage, DEVICE, TEAM);
    expect(handoff.runnerBundleId).toBe(`${IOS_UI_RUNNER_ID}.xctrunner`);
    expect(handoff.sourceCommit).toBe(IOS_UI_SOURCE_COMMIT);
    expect(handoff.nativeBuildExecuted).toBe(false);
    expect(handoff.buildExecutable).toBe('xcodebuild');
    expect(handoff.buildArguments).toContain(`DEVELOPMENT_TEAM=${TEAM}`);
    expect(Object.keys(handoff)).toEqual([
      'schemaVersion',
      'sourceCommit',
      'source',
      'wdaVersion',
      'runnerBundleId',
      'nativeBuildExecuted',
      'buildExecutable',
      'buildArguments',
      'launchNotes',
      'sourcePatchSha256',
    ]);
    expect(readFileSync(join(stage, 'WebDriverAgent/WebDriverAgent.xcodeproj/project.pbxproj'), 'utf8')).toContain(
      IOS_UI_RUNNER_ID,
    );
    expect(git.calls).toEqual(['git', 'git']);
  });

  it('stages a separately owned board-QA identity without building or contacting a device', () => {
    const { source, stage } = fixture();
    const receipt = stageBoardQaIosDriver(source, stage, DEVICE, TEAM);
    expect(receipt.runnerBundleId).toBe(`${BOARD_QA_RUNNER_ID}.xctrunner`);
    expect(receipt.build.arguments).toContain('build-for-testing');
    expect(receipt.prepareLaunch.arguments).toEqual([
      'exec',
      'tsx',
      'scripts/board-qa-ios-driver.ts',
      'prepare-launch',
      stage,
    ]);
    expect(readFileSync(join(stage, 'WebDriverAgent/WebDriverAgent.xcodeproj/project.pbxproj'), 'utf8')).toContain(
      BOARD_QA_RUNNER_ID,
    );
    expect(
      readFileSync(join(stage, 'WebDriverAgent/WebDriverAgentLib/Commands/FBSessionCommands.m'), 'utf8'),
    ).toContain('profileRunnerPid');
    expect(git.calls).toEqual(['git', 'git']);
  });

  it('refuses dirty source, simulator-style IDs, missing teams, and an existing stage', () => {
    const { source, stage } = fixture();
    expect(() => stageBoardQaIosDriver(source, stage, '11111111-2222-3333-4444-555555555555', TEAM)).toThrow(
      'physical iPhone',
    );
    expect(() => stageBoardQaIosDriver(source, stage, DEVICE, '')).toThrow('team ID');
    git.dirty = true;
    expect(() => stageBoardQaIosDriver(source, stage, DEVICE, TEAM)).toThrow('dirty');
    expect(existsSync(stage)).toBe(false);
    git.dirty = false;
    stageBoardQaIosDriver(source, stage, DEVICE, TEAM);
    expect(() => stageBoardQaIosDriver(source, stage, DEVICE, TEAM)).toThrow('fresh owned');
  });
});

describe('concrete board-QA runner launch preparation', () => {
  it('validates fragmented usbmuxd packets, exact USB identity, network byte order, and bidirectional half-close without devices', () => {
    const tests = String.raw`
import importlib.util, plistlib, socket, threading
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("boardqa_forward", "scripts/board-qa/usb-forward.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
def packet(contents, tag, version=1):
    payload = plistlib.dumps(contents)
    return module.HEADER.pack(module.HEADER.size + len(payload), version, 8, tag) + payload
class Connection:
    def __init__(self, payload):
        self.payload, self.sent, self.closed = payload, bytearray(), False
    def recv(self, length):
        received = self.payload[:min(length, 3)]
        self.payload = self.payload[len(received):]
        return received
    def sendall(self, payload): self.sent.extend(payload)
    def connect(self, address): assert address == "/var/run/usbmuxd"
    def settimeout(self, seconds): assert seconds == 10
    def close(self): self.closed = True
def messages(payload):
    parsed = []
    while payload:
        length, version, kind, tag = module.HEADER.unpack(payload[:16])
        assert (version, kind) == (1, 8)
        parsed.append(plistlib.loads(payload[16:length]))
        payload = payload[length:]
    return parsed
connection = Connection(packet({"Number": 0}, 2) + b"HTTP bytes")
assert module.request(connection, {"MessageType": "Connect"}, 2) == {"Number": 0}
assert connection.payload == b"HTTP bytes"
for bad in [packet({}, 3), packet({}, 2, version=2), module.HEADER.pack(module.MAX_PACKET + 1, 1, 8, 2)]:
    try: module.request(Connection(bad), {}, 2)
    except ConnectionError: pass
    else: raise AssertionError("Accepted malformed usbmuxd response")
device = "00008110-0000000000000001"
def entry(identity, connection_type, number):
    return {"DeviceID": number, "Properties": {"SerialNumber": identity, "ConnectionType": connection_type}}
inventory = {"DeviceList": [entry(device, "Network", 1), entry("another-device", "USB", 2), entry(device, "USB", 3)]}
connection = Connection(packet(inventory, 1) + packet({"Number": 0}, 2))
with patch.object(module.socket, "socket", return_value=connection):
    assert module.connect_device(device, 8211) is connection
assert messages(connection.sent)[1]["DeviceID"] == 3
assert messages(connection.sent)[1]["PortNumber"] == socket.htons(8211)
for entries in [[entry(device, "Network", 1)], [entry(device, "USB", 1), entry(device, "USB", 2)]]:
    connection = Connection(packet({"DeviceList": entries}, 1))
    with patch.object(module.socket, "socket", return_value=connection):
        try: module.connect_device(device, 8211)
        except ConnectionError: assert connection.closed
        else: raise AssertionError("Accepted absent or ambiguous USB identity")
caller, client = socket.socketpair()
upstream, peripheral = socket.socketpair()
stopping = threading.Event()
worker = threading.Thread(target=module.bridge, args=(client, upstream, stopping), daemon=True)
try:
    for connection in (caller, client, upstream, peripheral): connection.settimeout(1)
    worker.start()
    caller.sendall(b"request")
    assert peripheral.recv(7) == b"request"
    peripheral.sendall(b"response")
    assert caller.recv(8) == b"response"
    caller.shutdown(socket.SHUT_WR)
    assert peripheral.recv(1) == b""
    peripheral.sendall(b"tail")
    assert caller.recv(4) == b"tail"
    peripheral.shutdown(socket.SHUT_WR)
    worker.join(timeout=1)
    assert not worker.is_alive()
finally:
    stopping.set()
    for connection in (caller, client, upstream, peripheral): connection.close()
    worker.join(timeout=1)
`;
    expect(() => execFileSync('python3', ['-c', tests], { encoding: 'utf8', timeout: 10_000 })).not.toThrow();
  });

  it('requires a build and refuses changed staged source', () => {
    const { source, stage } = fixture();
    stageBoardQaIosDriver(source, stage, DEVICE, TEAM);
    expect(() => prepareBoardQaIosLaunch(stage)).toThrow();
    writeFileSync(join(stage, 'WebDriverAgent/WebDriverAgent.xcodeproj/project.pbxproj'), 'modified');
    expect(() => prepareBoardQaIosLaunch(stage)).toThrow('source changed');
  });

  it('patches only the owned target and preserves the original xctestrun and app environment', () => {
    const { source, stage } = fixture();
    stageBoardQaIosDriver(source, stage, DEVICE, TEAM);
    const products = join(stage, 'derivedData/Build/Products');
    mkdirSync(products, { recursive: true });
    const original = join(products, 'WebDriverAgentRunner.xctestrun');
    const specification = {
      WebDriverAgentRunner: {
        TestHostBundleIdentifier: `${BOARD_QA_RUNNER_ID}.xctrunner`,
        EnvironmentVariables: { EXISTING: 'keep' },
        TestHostPath: '__TESTROOT__/Debug-iphoneos/WebDriverAgentRunner-Runner.app',
      },
      AnotherTarget: { EnvironmentVariables: { USE_PORT: 'unchanged' } },
    };
    writePlist(original, specification);
    const instructions = prepareBoardQaIosLaunch(stage);
    const prepared = readPlist(join(products, 'BoardseshBoardQa.xctestrun'));
    expect(prepared.WebDriverAgentRunner).toEqual({
      ...specification.WebDriverAgentRunner,
      EnvironmentVariables: { EXISTING: 'keep', USE_PORT: '8211' },
    });
    expect(prepared.AnotherTarget).toEqual(specification.AnotherTarget);
    expect(readPlist(original)).toEqual(specification);
    expect(instructions.launch.arguments).toContain(`id=${DEVICE}`);
    expect(instructions.usbForward).toEqual({
      executable: 'vp',
      arguments: ['exec', 'python3', 'scripts/board-qa/usb-forward.py', '--device', DEVICE, '--port', '8211'],
    });
    expect(instructions.statusUrl).toBe('http://127.0.0.1:8211/status');
    expect(() => prepareBoardQaIosLaunch(stage)).not.toThrow();
    expect(git.calls).not.toContain('xcodebuild');
    expect(git.calls).not.toContain('xcrun');
  });

  it('supports the modern TestConfigurations shape and rejects another built runner', () => {
    const { source, stage } = fixture();
    stageBoardQaIosDriver(source, stage, DEVICE, TEAM);
    const products = join(stage, 'derivedData/Build/Products');
    mkdirSync(products, { recursive: true });
    const original = join(products, 'WebDriverAgentRunner.xctestrun');
    writePlist(original, {
      TestConfigurations: [
        {
          TestTargets: [
            { BlueprintName: 'WebDriverAgentRunner', TestHostBundleIdentifier: `${BOARD_QA_RUNNER_ID}.xctrunner` },
          ],
        },
      ],
    });
    expect(() => prepareBoardQaIosLaunch(stage)).not.toThrow();
    writePlist(original, { WebDriverAgentRunner: { TestHostBundleIdentifier: 'someone.else.runner' } });
    expect(() => prepareBoardQaIosLaunch(stage)).toThrow();
  });
});

it('waits for mounted iOS navigation inside every restart before resolving', async () => {
  vi.useFakeTimers();
  let queries = 0;
  const harness = await diagnosticDriver(async (url) => {
    if (url.pathname.endsWith('/elements')) {
      queries++;
      return Response.json({ value: queries === 1 ? [] : [{ ELEMENT: 'native-tab' }] });
    }
    return Response.json({ value: null });
  });
  let restarted = false;
  const completed = harness.driver.restart().then(() => {
    restarted = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(restarted).toBe(false);
  expect(harness.calls.filter((call) => call.path.includes('/wda/apps/')).map((call) => call.path)).toEqual([
    '/session/owned-session/wda/apps/terminate',
    '/session/owned-session/wda/apps/activate',
  ]);
  await vi.advanceTimersByTimeAsync(250);
  await completed;
  expect(queries).toBe(4);
});
