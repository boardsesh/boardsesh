import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialStableState, recordPlatformHistory, releaseHistory } from './lib/ota-stable';
import { tickStable, prepareStable, abortStable, parseStableArgs, saveState, readState } from './mobile-ota-stable';
import type { XpremAdminClient } from './lib/xprem-admin.mts';
import { activeFixture, candidateFixture, invokeWithoutAdmin } from './__tests__/helpers/ota-stable-fixtures';
import { hashSourceMapExport } from './mobile-upload-sourcemaps';
import { desiredOtaState } from '../infra/ota/config';

const mocks = vi.hoisted(() => ({ baseline: vi.fn(), promote: vi.fn(), validate: vi.fn(), unchanged: vi.fn() }));
vi.mock('./mobile-ota-promote.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mobile-ota-promote.ts')>()),
  captureProductionBaseline: mocks.baseline,
  promoteArchivedOta: mocks.promote,
  validateExport: mocks.validate,
  verifyUnchangedPlatforms: mocks.unchanged,
}));

const nativeUUIDs = { ios: '33333333-3333-3333-3333-333333333333', android: '44444444-4444-4444-4444-444444444444' };
const tempPaths: string[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.promote.mockResolvedValue(undefined);
  mocks.unchanged.mockResolvedValue(undefined);
  mocks.baseline.mockResolvedValue(candidateFixture().receipt.baselineProductionUpdateIds);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const path of tempPaths.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});
function writePromotionRecord(path: string, record: Record<string, unknown>): void {
  const previous = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...previous, ...record }));
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ota-stable-test-'));
  tempPaths.push(root);
  const state = { ...initialStableState(), active: activeFixture() };
  const candidate = state.active.candidate;
  const live = ['ios', 'android'].map((platform) => ({
    updateId: platform === 'ios' ? '31' : '32',
    platform,
    percentage: 5,
    controlUpdateId: platform === 'ios' ? '1' : '2',
    createdAt: state.active.startedAt,
  }));
  const baselineIds = { ...state.active.candidate.receipt.baselineProductionUpdateIds };
  mocks.baseline.mockImplementation(async () => ({ ...baselineIds }));
  const getUpdateRollout = vi.fn(async (_branch: string, runtime: string) => ({
    active: true,
    updates: live.filter(
      (entry) =>
        state.active.candidate.receipt.platforms[entry.platform as 'ios' | 'android'].runtimeVersion === runtime,
    ),
  }));
  const setUpdateRolloutPercentage = vi.fn(async (_branch: string, runtime: string, percentage: number, id: string) => {
    const index = live.findIndex((entry) => entry.updateId === id);
    if (index < 0) {
      throw new Error('No live rollout');
    }
    if (
      state.active.candidate.receipt.platforms[live[index].platform as 'ios' | 'android'].runtimeVersion !== runtime
    ) {
      throw new Error('Wrong runtime');
    }
    live[index].percentage = percentage;
    if (percentage === 100) {
      const platform = live[index].platform as 'ios' | 'android';
      baselineIds[platform] = nativeUUIDs[platform];
      live.splice(index, 1);
    }
  });
  const revertUpdateRollout = vi.fn(async (_branch: string, _runtime: string, id: string) => {
    const index = live.findIndex((entry) => entry.updateId === id);
    if (index < 0) {
      throw new Error('No live rollout');
    }
    const platform = live[index].platform as 'ios' | 'android';
    baselineIds[platform] =
      platform === 'ios' ? '55555555-5555-5555-5555-555555555555' : '66666666-6666-6666-6666-666666666666';
    live.splice(index, 1);
  });
  const client = {
    getRuntimeVersions: vi.fn(async () =>
      Object.values(candidate.receipt.platforms).map((entry) => entry.runtimeVersion),
    ),
    getUpdateRollout,
    setUpdateRolloutPercentage,
    revertUpdateRollout,
    getUpdateDetails: vi.fn(async (_branch: string, _runtime: string, id: string) => {
      const platform = ['31', '1'].includes(id) ? 'ios' : 'android';
      return {
        updateId: id,
        platform,
        updateUUID: ['31', '32'].includes(id)
          ? nativeUUIDs[platform]
          : state.active.candidate.receipt.baselineProductionUpdateIds[platform],
        commitHash: ['31', '32'].includes(id) ? state.active.candidate.receipt.commitHash : 'f'.repeat(40),
      };
    }),
    getUpdateHealth: vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, { devicesOnUpdate: 20, successfulDevices: 20, faultyDevices: 0 }])),
    ),
    getUpdateHealthHistory: vi.fn(async (_ids: string[]) => ({
      source: 'state',
      latest: {} as Record<string, { updateIssues: number; runtimeIssues: number }>,
    })),
  };
  const save = vi.fn();
  const options: Parameters<typeof tickStable>[0] = {
    client: client as unknown as XpremAdminClient,
    state,
    stagePath: root,
    manifestUrl: 'https://updates.test/manifest',
    token: 'publish-token',
    apply: true,
    now: new Date('2026-10-09T02:00:00Z'),
    clock: () => new Date('2026-10-09T02:01:00Z'),
    save,
    log: vi.fn(),
    liveStoreRuntimes: {
      schemaVersion: 1,
      checkedAt: '2026-10-09T02:00:00Z',
      ios: {
        version: '1.0.0',
        buildNumber: 1,
        runtimeVersion: candidate.receipt.platforms.ios.runtimeVersion,
        buildTag: `build-ios-v1.0.0-1-${candidate.receipt.platforms.ios.runtimeVersion.slice(0, 12)}`,
        commit: 'a'.repeat(40),
        protectedRuntimeVersions: [candidate.receipt.platforms.ios.runtimeVersion],
      },
      android: {
        version: '1.0.0',
        buildNumber: 1,
        runtimeVersion: candidate.receipt.platforms.android.runtimeVersion,
        buildTag: `build-android-v1.0.0-1-${candidate.receipt.platforms.android.runtimeVersion.slice(0, 12)}`,
        commit: 'a'.repeat(40),
        protectedRuntimeVersions: [candidate.receipt.platforms.android.runtimeVersion],
      },
    },
  };
  return { options, client, live, baselineIds, save, root };
}
describe('stable controller execution', () => {
  it.each(['ios', 'android'] as const)(
    'prepares, starts, soaks and finishes only public %s, then admits its sibling at the same SHA',
    async (platform) => {
      const { options, root, live, client, baselineIds } = fixture();
      const sibling = platform === 'ios' ? 'android' : 'ios';
      const originalReceipt = candidateFixture().receipt;
      const commit = originalReceipt.commitHash;
      options.state.active = null;
      live.splice(0);
      options.liveStoreRuntimes![sibling].runtimeVersion = 'f'.repeat(40);
      writeFileSync(join(root, 'receipt.json'), JSON.stringify(originalReceipt));
      mocks.baseline.mockImplementation(async (input: { selectedPlatforms: readonly ('ios' | 'android')[] }) => ({
        ios: input.selectedPlatforms.includes('ios') ? baselineIds.ios : null,
        android: input.selectedPlatforms.includes('android') ? baselineIds.android : null,
      }));
      mocks.promote.mockImplementation(
        async (input: Parameters<typeof import('./mobile-ota-promote').promoteArchivedOta>[0]) => {
          if (input.branch !== 'production') {
            return;
          }
          const selected = input.selectedPlatforms!;
          expect(selected).toHaveLength(1);
          const currentPlatform = selected[0];
          const id = currentPlatform === 'ios' ? '31' : '32';
          const record = {
            updateIds: { [currentPlatform]: id },
            unchangedPlatforms: {},
            baselineUpdateIds: { [currentPlatform]: baselineIds[currentPlatform] },
          };
          input.rollout!.onRecord!(record);
          writePromotionRecord(input.rollout!.receiptPath, record);
          live.push({
            platform: currentPlatform,
            updateId: id,
            percentage: 5,
            controlUpdateId: currentPlatform === 'ios' ? '1' : '2',
            createdAt: options.now.toISOString(),
          });
        },
      );
      const prepared = await prepareStable(options, '101', commit, '102');
      expect(prepared?.platforms).toEqual([platform]);
      expect(prepared?.receipt.baselineProductionUpdateIds).toEqual({
        [platform]: originalReceipt.baselineProductionUpdateIds[platform],
        [sibling]: null,
      });
      expect(mocks.promote).toHaveBeenCalledWith(expect.objectContaining({ branch: 'pr-stable-candidate' }));
      prepared!.qaPassed = true;
      await tickStable(options);
      expect(options.state.active).toMatchObject({ platforms: [platform], phase: 'ramping' });
      const start = Date.parse(options.state.active!.startedAt);
      for (const [hours, percentage] of [
        [4, 10],
        [8, 25],
        [12, 50],
        [20, 100],
      ]) {
        options.now = new Date(start + hours * 3600_000);
        await tickStable(options);
        expect(client.setUpdateRolloutPercentage).toHaveBeenLastCalledWith(
          'production',
          originalReceipt.platforms[platform].runtimeVersion,
          percentage,
          platform === 'ios' ? '31' : '32',
        );
      }
      expect(options.state.active).toBeNull();
      expect(releaseHistory(options.state, platform).lastCompletedCommit).toBe(commit);
      expect(releaseHistory(options.state, sibling)).toEqual({
        lastStartedDate: null,
        lastCompletedCommit: null,
        rejectedCommit: null,
      });
      const productionCaptures = mocks.baseline.mock.calls.filter(([input]) => input.branch === 'production');
      expect(productionCaptures.length).toBeGreaterThan(0);
      expect(
        productionCaptures.every(([input]) => JSON.stringify(input.selectedPlatforms) === JSON.stringify([platform])),
      ).toBe(true);
      expect(client.revertUpdateRollout).not.toHaveBeenCalled();

      // A fresh preparation can admit the same commit for the newly public sibling.
      options.liveStoreRuntimes![sibling].runtimeVersion = originalReceipt.platforms[sibling].runtimeVersion;
      writeFileSync(join(root, 'receipt.json'), JSON.stringify(originalReceipt));
      const next = await prepareStable(options, '101', commit, '103');
      expect(next?.platforms).toEqual([sibling]);
      next!.qaPassed = true;
      await tickStable(options);
      expect(options.state.active).toMatchObject({
        platforms: [sibling],
        updateIds: { [sibling]: sibling === 'ios' ? '31' : '32' },
      });
      expect(releaseHistory(options.state, platform).lastCompletedCommit).toBe(commit);
      expect(releaseHistory(options.state, sibling).lastCompletedCommit).toBeNull();
    },
  );

  it('narrows a paired frozen candidate at start and keeps the sibling eligible in the same cycle', async () => {
    const { options, root, live } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    recordPlatformHistory(options.state, ['ios'], { lastStartedDate: '2026-10-08' });
    options.state.lastStartedDate = '2026-10-08';
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(options.state.candidate));
    mocks.promote.mockImplementationOnce(
      async (input: Parameters<typeof import('./mobile-ota-promote').promoteArchivedOta>[0]) => {
        expect(input.selectedPlatforms).toEqual(['android']);
        writePromotionRecord(input.rollout!.receiptPath, { updateIds: { android: '32' }, unchangedPlatforms: {} });
      },
    );
    await tickStable(options);
    expect(options.state.active).toMatchObject({ platforms: ['android'] });
    expect(options.state.active).not.toHaveProperty('candidate.platforms');
    expect(options.state.candidate?.receipt.commitHash).toBe(candidateFixture().receipt.commitHash);
  });

  it.each(['ios', 'android'] as const)(
    'does not enlarge active %s scope when its sibling becomes public',
    async (platform) => {
      const { options, live, client } = fixture();
      const sibling = platform === 'ios' ? 'android' : 'ios';
      options.state.active!.platforms = [platform];
      delete options.state.active!.updateIds[sibling];
      live.splice(
        live.findIndex((entry) => entry.platform === sibling),
        1,
      );
      options.liveStoreRuntimes![sibling].runtimeVersion = 'f'.repeat(40);
      await tickStable(options);
      options.liveStoreRuntimes![sibling].runtimeVersion = candidateFixture().receipt.platforms[sibling].runtimeVersion;
      options.now = new Date('2026-10-09T06:01:00Z');
      await tickStable(options);
      expect(options.state.active?.platforms).toEqual([platform]);
      expect(client.setUpdateRolloutPercentage.mock.calls.map((call) => call[1])).toEqual([
        candidateFixture().receipt.platforms[platform].runtimeVersion,
        candidateFixture().receipt.platforms[platform].runtimeVersion,
      ]);
      expect(mocks.promote).not.toHaveBeenCalled();
      expect(client.revertUpdateRollout).not.toHaveBeenCalled();
    },
  );

  it.each(['ios', 'android'] as const)(
    'recovers and aborts only the selected %s lease without a sibling baseline',
    async (platform) => {
      const { options, root, live, client, baselineIds } = fixture();
      const sibling = platform === 'ios' ? 'android' : 'ios';
      const id = platform === 'ios' ? '31' : '32';
      options.state.active!.platforms = [platform];
      options.state.active!.phase = 'starting';
      options.state.active!.updateIds = {};
      live.splice(
        live.findIndex((entry) => entry.platform === sibling),
        1,
      );
      baselineIds[sibling] = null;
      writeFileSync(
        join(root, 'rollout-receipt.json'),
        JSON.stringify({
          branch: 'production',
          commitHash: candidateFixture().receipt.commitHash,
          updateIds: { [platform]: id },
          unchangedPlatforms: {},
          baselineUpdateIds: candidateFixture().receipt.baselineProductionUpdateIds,
        }),
      );
      await abortStable(options);
      expect(options.state.active).toBeNull();
      expect(client.revertUpdateRollout.mock.calls.map((call) => call[2])).toEqual([id]);
      expect(
        mocks.baseline.mock.calls.every(
          ([input]) => JSON.stringify(input.selectedPlatforms) === JSON.stringify([platform]),
        ),
      ).toBe(true);
      expect(releaseHistory(options.state, platform).rejectedCommit).toBe(candidateFixture().receipt.commitHash);
      expect(releaseHistory(options.state, sibling).rejectedCommit).toBeNull();
    },
  );

  it('refuses recovered ownership outside the frozen active scope before any release write', async () => {
    const { options, root, live, client } = fixture();
    live.splice(0);
    options.state.active!.platforms = ['ios'];
    options.state.active!.phase = 'starting';
    options.state.active!.updateIds = {};
    writeFileSync(
      join(root, 'rollout-receipt.json'),
      JSON.stringify({
        branch: 'production',
        commitHash: candidateFixture().receipt.commitHash,
        updateIds: { android: '32' },
        unchangedPlatforms: {},
        baselineUpdateIds: candidateFixture().receipt.baselineProductionUpdateIds,
      }),
    );
    await expect(tickStable(options)).rejects.toThrow('outside the active platform scope');
    expect(mocks.promote).not.toHaveBeenCalled();
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
  });

  it('never expands a frozen single-platform candidate to a different compatible sibling', async () => {
    const { options, root, live, client } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = { ...candidateFixture(), platforms: ['android'] };
    options.liveStoreRuntimes!.android.runtimeVersion = 'f'.repeat(40);
    options.operation = 'start';
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(options.state.candidate));
    await expect(tickStable(options)).rejects.toThrow('production soaking is paused');
    expect(options.state.active).toBeNull();
    expect(mocks.promote).not.toHaveBeenCalled();
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
  });

  it('requires frozen scope equality before starting a newly scoped checkpoint', async () => {
    const { options, root, live } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = { ...candidateFixture(), platforms: ['ios'] };
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    await expect(tickStable(options)).rejects.toThrow('Frozen artifact differs');
    expect(options.state.active).toBeNull();
    expect(mocks.promote).not.toHaveBeenCalled();
  });

  it('pauses candidate preparation when neither runtime is publicly released', async () => {
    const { options, root } = fixture();
    options.state.active = null;
    options.liveStoreRuntimes!.ios.runtimeVersion = 'f'.repeat(40);
    options.liveStoreRuntimes!.android.runtimeVersion = 'f'.repeat(40);
    writeFileSync(join(root, 'receipt.json'), JSON.stringify(candidateFixture().receipt));
    expect(await prepareStable(options, '101', candidateFixture().receipt.commitHash, '102')).toBeNull();
    expect(mocks.promote).not.toHaveBeenCalled();
    expect(mocks.baseline).not.toHaveBeenCalled();
    expect(options.state.notifications?.pending).toEqual([
      expect.objectContaining({ kind: 'hold', commit: candidateFixture().receipt.commitHash }),
    ]);
  });
  it('holds without live-store evidence and announces an unchanged hold only once', async () => {
    const { options, client } = fixture();
    options.liveStoreRuntimes = null;
    await tickStable(options);
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
    expect(options.state.active?.percentage).toBe(5);
    expect(options.state.notifications?.pending.map((event) => event.kind)).toEqual(['hold']);
    await abortStable(options);
    expect(client.revertUpdateRollout).toHaveBeenCalledTimes(2);
    expect(options.state.active).toBeNull();
  });
  it.each(['start', 'force-release'] as const)(
    'manual %s cannot bypass missing or incompatible public store runtime evidence',
    async (operation) => {
      for (const evidence of ['missing', 'mismatched'] as const) {
        const { options, root, live, client } = fixture();
        live.splice(0);
        options.state.active = null;
        options.state.candidate = candidateFixture();
        options.operation = operation;
        options.expectedSha = candidateFixture().receipt.commitHash;
        writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
        if (evidence === 'missing') {
          options.liveStoreRuntimes = null;
        } else {
          options.liveStoreRuntimes!.ios.runtimeVersion = 'f'.repeat(40);
          options.liveStoreRuntimes!.android.runtimeVersion = 'f'.repeat(40);
        }
        await expect(tickStable(options)).rejects.toThrow('production soaking is paused');
        expect(mocks.promote).not.toHaveBeenCalled();
        expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
        expect(client.revertUpdateRollout).not.toHaveBeenCalled();
        expect(options.state.active).toBeNull();
        expect(options.state.candidate?.receipt.commitHash).toBe(candidateFixture().receipt.commitHash);
        expect(options.state.notifications?.pending.map((event) => event.kind)).toEqual(['hold']);
      }
    },
  );
  it('retires a recorded forced finish when public store runtimes change', async () => {
    const { options, root, client } = fixture();
    options.state.active!.forceRelease = true;
    options.state.active!.phase = 'finishing';
    options.liveStoreRuntimes!.android.runtimeVersion = 'f'.repeat(40);
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout.mock.calls.map((call) => call[2])).toEqual(['31', '32']);
    expect(options.state.active).toBeNull();
    expect(options.state.rejectedCommit).toBe(candidateFixture().receipt.commitHash);
  });
  it.each(['start', 'force-release'] as const)(
    'manual %s fails after safely reverting an incompatible active candidate',
    async (operation) => {
      const { options, root, client } = fixture();
      options.state.active!.phase = 'starting';
      options.operation = operation;
      options.expectedSha = candidateFixture().receipt.commitHash;
      options.liveStoreRuntimes!.android.runtimeVersion = 'f'.repeat(40);
      writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
      await expect(tickStable(options)).rejects.toThrow('production soaking is paused');
      expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
      expect(client.revertUpdateRollout.mock.calls.map((call) => call[2])).toEqual(['31', '32']);
      expect(options.state.active).toBeNull();
      expect(options.state.rejectedCommit).toBe(candidateFixture().receipt.commitHash);
      expect(options.state.notifications?.pending.filter((event) => event.kind === 'hold')).toHaveLength(1);
    },
  );
  it('retires only owned canaries when public store runtimes change, preserving foreign rollouts', async () => {
    const { options, client } = fixture();
    const foreignRuntime = 'f'.repeat(40);
    const ownedRuntimes = Object.values(candidateFixture().receipt.platforms).map(
      (platform) => platform.runtimeVersion,
    );
    options.liveStoreRuntimes!.android.runtimeVersion = foreignRuntime;
    client.getRuntimeVersions.mockResolvedValue([...ownedRuntimes, foreignRuntime]);
    const originalRead = client.getUpdateRollout.getMockImplementation()!;
    client.getUpdateRollout.mockImplementation(async (branch, runtime) =>
      runtime === foreignRuntime
        ? {
            active: true,
            updates: [
              {
                updateId: '99',
                platform: 'android',
                percentage: 25,
                controlUpdateId: '98',
                createdAt: '2026-10-09T01:00:00Z',
              },
            ],
          }
        : originalRead(branch, runtime),
    );
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout.mock.calls.map((call) => call[2])).toEqual(['31', '32']);
    expect(options.state.active).toBeNull();
    expect(options.state.rejectedCommit).toBe(candidateFixture().receipt.commitHash);
    expect(options.state.notifications?.pending.filter((event) => event.kind === 'rollout-reverted')).toHaveLength(2);
  });
  it('runtime mismatch in a read-only plan performs no aborts or notification writes', async () => {
    const { options, client, save } = fixture();
    options.apply = false;
    options.liveStoreRuntimes!.android.runtimeVersion = 'f'.repeat(40);
    await tickStable(options);
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(options.state.notifications).toBeUndefined();
  });
  it('keeps an abort with no active or pending candidate quiet', async () => {
    const { options, live } = fixture();
    options.state.active = null;
    live.splice(0);
    await abortStable(options);
    expect(options.state.notifications).toBeUndefined();
  });
  it('recovers a partial runtime-change abort with foreign rollouts even during store lookup failure', async () => {
    const { options, client, root } = fixture();
    const foreignRuntime = 'f'.repeat(40);
    options.liveStoreRuntimes!.android.runtimeVersion = foreignRuntime;
    client.getRuntimeVersions.mockResolvedValue([
      ...Object.values(candidateFixture().receipt.platforms).map((platform) => platform.runtimeVersion),
      foreignRuntime,
    ]);
    const originalRead = client.getUpdateRollout.getMockImplementation()!;
    client.getUpdateRollout.mockImplementation(async (branch, runtime) =>
      runtime === foreignRuntime
        ? {
            active: true,
            updates: [
              {
                updateId: '99',
                platform: 'android',
                percentage: 25,
                controlUpdateId: '98',
                createdAt: '2026-10-09T01:00:00Z',
              },
            ],
          }
        : originalRead(branch, runtime),
    );
    const write = client.revertUpdateRollout.getMockImplementation()!;
    client.revertUpdateRollout.mockImplementationOnce(write).mockRejectedValueOnce(new Error('Android unavailable'));
    await expect(tickStable(options)).rejects.toThrow('Android unavailable');
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    options.state = readState(path);
    expect(options.state.active).toMatchObject({ phase: 'reverting', runtimeChangeAbort: true });
    options.liveStoreRuntimes = null;
    await tickStable(options);
    expect(client.revertUpdateRollout.mock.calls.map((call) => call[2])).toEqual(['31', '32', '32']);
    expect(options.state.active).toBeNull();
  });
  it('uses live authenticated empty-target reads only for the frozen candidate, preserving production baselines', async () => {
    const { options, root } = fixture();
    const candidate = candidateFixture();
    writeFileSync(join(root, 'receipt.json'), JSON.stringify(candidate.receipt));
    mocks.baseline
      .mockResolvedValueOnce(candidate.receipt.baselineProductionUpdateIds)
      .mockResolvedValueOnce({ ios: null, android: null });
    const prepared = await prepareStable(options, '101', candidate.receipt.commitHash, '102');
    expect(mocks.baseline.mock.calls[0][0]).not.toHaveProperty('emptyBranchReader');
    expect(mocks.baseline.mock.calls[1][0]).toMatchObject({
      branch: 'pr-stable-candidate',
      emptyBranchReader: options.client,
    });
    expect(mocks.promote).toHaveBeenCalledWith(
      expect.objectContaining({ branch: 'pr-stable-candidate', emptyBranchReader: options.client }),
    );
    expect(prepared?.receipt.baselineProductionUpdateIds).toEqual(candidate.receipt.baselineProductionUpdateIds);
    expect(
      JSON.parse(readFileSync(join(root, 'candidate-upload-receipt.json'), 'utf8')).baselineProductionUpdateIds,
    ).toEqual({ ios: null, android: null });
  });
  it.each([nativeUUIDs.ios, -1])(
    'refuses echoed5 lease ID %s before PUT/finalize and leaves a parseable checkpoint',
    async (updateId) => {
      const { options, root, live } = fixture();
      live.splice(0);
      options.state.active = null;
      const candidate = candidateFixture();
      const expoConfig = {
        updates: { requestHeaders: { 'expo-app-id': desiredOtaState.appId, 'expo-channel-name': 'production' } },
      };
      for (const platform of ['ios', 'android'] as const) {
        const bundlePath = `_expo/static/js/${platform}/main.hbc`;
        mkdirSync(join(root, platform, '_expo/static/js', platform), { recursive: true });
        const bundle = Buffer.from(`${platform}: frozen test export`);
        candidate.receipt.platforms[platform].bundleSha256 = createHash('sha256').update(bundle).digest('hex');
        writeFileSync(join(root, platform, bundlePath), bundle);
        writeFileSync(
          join(root, platform, 'metadata.json'),
          JSON.stringify({
            version: 0,
            bundler: 'metro',
            fileMetadata: { [platform]: { bundle: bundlePath, assets: [] } },
          }),
        );
        writeFileSync(join(root, platform, 'expoConfig.json'), JSON.stringify(expoConfig));
        candidate.receipt.platforms[platform].fileHashes = hashSourceMapExport(join(root, platform));
      }
      options.state.candidate = candidate;
      options.now = new Date('2026-10-08T22:00:00Z');
      writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidate));
      const statePath = join(root, 'state.json');
      options.save = () => saveState(statePath, options.state, '201');
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const resolveUrl = () => {
          if (input instanceof URL) {
            return input.href;
          }
          if (typeof input === 'string') {
            return input;
          }
          return input.url;
        };
        const url = new URL(resolveUrl());
        const platform = (url.searchParams.get('platform') ?? new Headers(init.headers).get('expo-platform')) as
          | 'ios'
          | 'android';
        if (url.pathname === '/manifest') {
          return Response.json({
            id: candidate.receipt.baselineProductionUpdateIds[platform],
            runtimeVersion: candidate.receipt.platforms[platform].runtimeVersion,
            launchAsset: {
              hash: Buffer.from(candidate.receipt.platforms[platform].bundleSha256, 'hex').toString('base64url'),
            },
            assets: [],
            extra: { branch: 'production', expoClient: expoConfig },
          });
        }
        if (url.pathname.includes('/requestUploadUrl/')) {
          return Response.json({
            updateId,
            rolloutPercentage: 5,
            uploadRequests: [
              {
                requestUploadUrl: `https://bucket.test/${platform}`,
                fileName: 'main.hbc',
                filePath: `_expo/static/js/${platform}/main.hbc`,
              },
            ],
          });
        }
        throw new Error(`Unexpected request ${init.method ?? 'GET'} ${url.pathname}`);
      });
      vi.stubGlobal('fetch', fetchMock);
      const actual = await vi.importActual<typeof import('./mobile-ota-promote.ts')>('./mobile-ota-promote.ts');
      mocks.promote.mockImplementationOnce(actual.promoteArchivedOta);
      await expect(tickStable(options)).rejects.toThrow(typeof updateId === 'number' ? 'numeric id' : 'valid updateId');
      expect(readState(statePath).active).toMatchObject({ phase: 'starting', updateIds: {}, unchangedPlatforms: {} });
      expect(options.state.active).toMatchObject({ updateIds: {} });
      expect(JSON.parse(readFileSync(join(root, 'rollout-receipt.json'), 'utf8')).updateIds).toEqual({});
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const resolveRequestUrl = () => {
            if (typeof input === 'string') {
              return input;
            }
            if (input instanceof URL) {
              return input.href;
            }
            return input.url;
          };
          return init?.method === 'PUT' || resolveRequestUrl().includes('/markUpdateAsUploaded/');
        }),
      ).toBe(false);
      await abortStable(options);
      expect(options.state.active).toBeNull();
    },
  );

  it('refuses malformed callback and finally receipt ownership without mutating the active checkpoint', async () => {
    const { options, root, live } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    const path = join(root, 'state.json');
    options.save = () => saveState(path, options.state, '201');
    mocks.promote.mockImplementationOnce(
      async (input: Parameters<typeof import('./mobile-ota-promote').promoteArchivedOta>[0]) => {
        const malformed = {
          updateIds: { ios: nativeUUIDs.ios },
          unchangedPlatforms: {},
          baselineUpdateIds: candidateFixture().receipt.baselineProductionUpdateIds,
        };
        writePromotionRecord(input.rollout!.receiptPath, malformed);
        input.rollout!.onRecord!(malformed);
        throw new Error('Must never reach simulated upload');
      },
    );
    await expect(tickStable(options)).rejects.toThrow('numeric id');
    expect(readState(path).active?.updateIds).toEqual({});
    expect(options.state.active).toMatchObject({ updateIds: {} });
  });
  it('atomically checkpoints each promotion record before simulated uploads/finalize', async () => {
    const { options, root, live } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    const path = join(root, 'state.json');
    options.save = () => saveState(path, options.state, '201');
    mocks.promote.mockImplementationOnce(
      async (input: Parameters<typeof import('./mobile-ota-promote').promoteArchivedOta>[0]) => {
        const record = {
          updateIds: {},
          unchangedPlatforms: { android: candidateFixture().receipt.baselineProductionUpdateIds.android! },
          baselineUpdateIds: candidateFixture().receipt.baselineProductionUpdateIds,
        };
        input.rollout!.onRecord!(record);
        expect(readState(path).active).toMatchObject({
          phase: 'starting',
          updateIds: {},
          unchangedPlatforms: record.unchangedPlatforms,
        });
        const leased = { ...record, updateIds: { ios: '31' } };
        input.rollout!.onRecord!(leased);
        expect(readState(path).active).toMatchObject({
          phase: 'starting',
          updateIds: { ios: '31' },
          unchangedPlatforms: record.unchangedPlatforms,
        });
        // Simulate a process failure after bytes could have been uploaded.
        writePromotionRecord(input.rollout!.receiptPath, leased);
        throw new Error('Interrupted finalize');
      },
    );
    await expect(tickStable(options)).rejects.toThrow('Interrupted finalize');
    expect(readState(path).active).toMatchObject({
      phase: 'starting',
      updateIds: { ios: '31' },
      unchangedPlatforms: { android: candidateFixture().receipt.baselineProductionUpdateIds.android },
    });
    expect(options.state.notifications?.pending.filter((event) => event.kind === 'canary-started') ?? []).toEqual([]);
  });

  it('recovers a trusted live lease before ownership classification and can resume the mixed release', async () => {
    const { options, root, live } = fixture();
    options.state.active!.phase = 'starting';
    options.state.active!.updateIds = {};
    live.splice(1, 1);
    const candidate = options.state.active!.candidate;
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidate));
    writeFileSync(
      join(root, 'rollout-receipt.json'),
      JSON.stringify({
        branch: 'production',
        commitHash: candidate.receipt.commitHash,
        updateIds: { ios: '31' },
        unchangedPlatforms: { android: candidate.receipt.baselineProductionUpdateIds.android },
        baselineUpdateIds: candidate.receipt.baselineProductionUpdateIds,
      }),
    );
    await tickStable(options);
    expect(options.state.active).toMatchObject({
      phase: 'ramping',
      updateIds: { ios: '31' },
      unchangedPlatforms: { android: candidate.receipt.baselineProductionUpdateIds.android },
    });
  });

  it('aborts a recovered pending lease without downloading or reading an expired archive', async () => {
    const { options, root, live, client } = fixture();
    live.splice(0);
    options.state.active!.phase = 'starting';
    options.state.active!.updateIds = {};
    const candidate = options.state.active!.candidate;
    writeFileSync(
      join(root, 'rollout-receipt.json'),
      JSON.stringify({
        branch: 'production',
        commitHash: candidate.receipt.commitHash,
        updateIds: { ios: '31' },
        unchangedPlatforms: { android: candidate.receipt.baselineProductionUpdateIds.android },
        baselineUpdateIds: candidate.receipt.baselineProductionUpdateIds,
      }),
    );
    mocks.unchanged.mockRejectedValue(new Error('Expired archive'));
    await abortStable(options);
    expect(options.state.active).toBeNull();
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
    expect(mocks.unchanged).not.toHaveBeenCalled();
  });
  it('handles both unchanged platforms without health, percentage, or revert writes', async () => {
    const { options, root, live, client } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      writePromotionRecord(input.rollout.receiptPath, {
        updateIds: {},
        unchangedPlatforms: candidateFixture().receipt.baselineProductionUpdateIds,
      });
    });
    await tickStable(options);
    expect(options.state.active).toBeNull();
    expect(options.state.lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
    expect(options.state.lastStartedDate).toBe('2026-10-08');
    expect(client.getUpdateHealth).not.toHaveBeenCalled();
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
  });

  it('recovers attestations newer than a starting checkpoint and preserves a newer waiting candidate', async () => {
    const { options, root, live, client } = fixture();
    live.splice(0);
    options.state.active!.phase = 'starting';
    options.state.active!.updateIds = {};
    const activeCandidate = options.state.active!.candidate;
    const newer = { ...candidateFixture(), receipt: { ...candidateFixture().receipt, commitHash: 'f'.repeat(40) } };
    options.state.candidate = newer;
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(activeCandidate));
    writeFileSync(
      join(root, 'rollout-receipt.json'),
      JSON.stringify({
        branch: 'production',
        commitHash: activeCandidate.receipt.commitHash,
        updateIds: {},
        baselineUpdateIds: activeCandidate.receipt.baselineProductionUpdateIds,
        unchangedPlatforms: activeCandidate.receipt.baselineProductionUpdateIds,
      }),
    );
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      expect(JSON.parse(readFileSync(input.rollout.receiptPath, 'utf8')).unchangedPlatforms).toEqual(
        activeCandidate.receipt.baselineProductionUpdateIds,
      );
    });
    await tickStable(options);
    expect(options.state.active).toBeNull();
    expect(options.state.candidate).toEqual(newer);
    expect(options.state.lastCompletedCommit).toBe(activeCandidate.receipt.commitHash);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(mocks.unchanged).toHaveBeenCalledWith(
      expect.objectContaining({ unchangedPlatforms: activeCandidate.receipt.baselineProductionUpdateIds }),
    );
  });

  it.each(['ios', 'android'] as const)('starts and recovers a mixed candidate with %s unchanged', async (unchanged) => {
    const { options, root, live } = fixture();
    const changed = unchanged === 'ios' ? 'android' : 'ios';
    const id = changed === 'ios' ? '31' : '32';
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      writePromotionRecord(input.rollout.receiptPath, {
        updateIds: { [changed]: id },
        unchangedPlatforms: { [unchanged]: candidateFixture().receipt.baselineProductionUpdateIds[unchanged] },
      });
    });
    await tickStable(options);
    expect(options.state.active).toMatchObject({
      phase: 'ramping',
      updateIds: { [changed]: id },
      unchangedPlatforms: { [unchanged]: candidateFixture().receipt.baselineProductionUpdateIds[unchanged] },
      completedPlatforms: {},
    });
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    expect(readState(path).active).toEqual(options.state.active);
  });

  it.each(['ios', 'android'] as const)(
    'ramps, finishes, and refreshes baselines without mutating the unchanged %s head',
    async (unchanged) => {
      const { options, live, client } = fixture();
      const changed = unchanged === 'ios' ? 'android' : 'ios';
      const active = options.state.active!;
      delete active.updateIds[unchanged];
      active.unchangedPlatforms = { [unchanged]: active.candidate.receipt.baselineProductionUpdateIds[unchanged]! };
      live.splice(
        live.findIndex((entry) => entry.platform === unchanged),
        1,
      );
      const changedId = active.updateIds[changed]!;
      await tickStable(options);
      expect(client.setUpdateRolloutPercentage).toHaveBeenLastCalledWith(
        'production',
        active.candidate.receipt.platforms[changed].runtimeVersion,
        10,
        changedId,
      );
      expect(client.getUpdateHealth.mock.calls.flat(2)).not.toContain(active.unchangedPlatforms[unchanged]);
      options.state.candidate = {
        ...candidateFixture(),
        receipt: { ...candidateFixture().receipt, commitHash: 'f'.repeat(40) },
      };
      active.percentage = 50;
      active.stepSince = '2026-10-09T10:00:00Z';
      live[0].percentage = 50;
      options.now = new Date('2026-10-09T22:00:00Z');
      await tickStable(options);
      expect(options.state.active).toBeNull();
      expect(client.setUpdateRolloutPercentage).toHaveBeenCalledTimes(2);
      expect(client.setUpdateRolloutPercentage).toHaveBeenLastCalledWith(
        'production',
        active.candidate.receipt.platforms[changed].runtimeVersion,
        100,
        changedId,
      );
      expect(options.state.candidate?.receipt.baselineProductionUpdateIds).toEqual({
        [unchanged]: active.unchangedPlatforms[unchanged],
        [changed]: nativeUUIDs[changed],
      });
    },
  );

  it.each(['ios', 'android'] as const)(
    'preserves an external %s replacement and aborts only the changed sibling without archive reads',
    async (unchanged) => {
      const { options, live, client, baselineIds } = fixture();
      const changed = unchanged === 'ios' ? 'android' : 'ios';
      const active = options.state.active!;
      delete active.updateIds[unchanged];
      active.unchangedPlatforms = { [unchanged]: active.candidate.receipt.baselineProductionUpdateIds[unchanged]! };
      live.splice(
        live.findIndex((entry) => entry.platform === unchanged),
        1,
      );
      const external = '77777777-7777-7777-7777-777777777777';
      baselineIds[unchanged] = external;
      mocks.unchanged.mockRejectedValue(new Error('Expired ZIP must not be read'));
      await tickStable(options);
      expect(options.state.active).toBeNull();
      expect(baselineIds[unchanged]).toBe(external);
      expect(client.revertUpdateRollout).toHaveBeenCalledOnce();
      expect(client.revertUpdateRollout).toHaveBeenCalledWith(
        'production',
        active.candidate.receipt.platforms[changed].runtimeVersion,
        active.updateIds[changed],
      );
      expect(mocks.unchanged).not.toHaveBeenCalled();
    },
  );

  it('holds on absent changed-platform health without inventing an unchanged cohort', async () => {
    const { options, live, client } = fixture();
    options.state.active!.unchangedPlatforms = { ios: candidateFixture().receipt.baselineProductionUpdateIds.ios! };
    delete options.state.active!.updateIds.ios;
    live.splice(0, 1);
    client.getUpdateHealth.mockResolvedValue({});
    await tickStable(options);
    expect(options.state.active?.percentage).toBe(5);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
  });

  it('refuses unchanged byte/config drift before any ramp write', async () => {
    const { options, live, client } = fixture();
    options.state.active!.unchangedPlatforms = { ios: candidateFixture().receipt.baselineProductionUpdateIds.ios! };
    delete options.state.active!.updateIds.ios;
    live.splice(0, 1);
    mocks.unchanged.mockRejectedValue(new Error('production asset hashes differ from stage'));
    await expect(tickStable(options)).rejects.toThrow('asset hashes differ');
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.getUpdateHealth).not.toHaveBeenCalled();
  });
  it('rechecks unchanged bytes after reading health, immediately before the ramp write', async () => {
    const { options, live, client } = fixture();
    options.state.active!.unchangedPlatforms = { ios: candidateFixture().receipt.baselineProductionUpdateIds.ios! };
    delete options.state.active!.updateIds.ios;
    live.splice(0, 1);
    mocks.unchanged
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('unchanged baseline UUID differs from stage'));
    await expect(tickStable(options)).rejects.toThrow('unchanged baseline UUID differs');
    expect(client.getUpdateHealth).toHaveBeenCalled();
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
  });

  it('reverts only the changed canary when its actual cohort is unhealthy', async () => {
    const { options, live, client, baselineIds } = fixture();
    const active = options.state.active!;
    active.unchangedPlatforms = { ios: active.candidate.receipt.baselineProductionUpdateIds.ios! };
    delete active.updateIds.ios;
    live.splice(0, 1);
    client.getUpdateHealth.mockImplementation(async (ids) =>
      Object.fromEntries(
        ids.map((id) => [
          id,
          {
            devicesOnUpdate: 20,
            successfulDevices: id === nativeUUIDs.android ? 0 : 20,
            faultyDevices: id === nativeUUIDs.android ? 20 : 0,
          },
        ]),
      ),
    );
    await tickStable(options);
    expect(options.state.active).toBeNull();
    expect(client.revertUpdateRollout).toHaveBeenCalledOnce();
    expect(client.revertUpdateRollout).toHaveBeenCalledWith(
      'production',
      active.candidate.receipt.platforms.android.runtimeVersion,
      '32',
    );
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(baselineIds.ios).toBe(active.unchangedPlatforms.ios);
  });

  it('resumes an already-completed changed finish without writing to the unchanged platform', async () => {
    const { options, live, client, baselineIds } = fixture();
    const active = options.state.active!;
    active.phase = 'finishing';
    active.unchangedPlatforms = { ios: active.candidate.receipt.baselineProductionUpdateIds.ios! };
    delete active.updateIds.ios;
    live.splice(0);
    baselineIds.android = nativeUUIDs.android;
    await tickStable(options);
    expect(options.state.active).toBeNull();
    expect(options.state.lastCompletedCommit).toBe(active.candidate.receipt.commitHash);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
    expect(client.getUpdateHealth.mock.calls.flat(2)).not.toContain(active.unchangedPlatforms.ios);
  });
  it('starts archived bytes, saves leased IDs and starts clocks after confirmations', async () => {
    const { options, root, live } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    options.clock = () => new Date('2026-10-08T22:30:00Z');
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      writePromotionRecord(input.rollout.receiptPath, { updateIds: { ios: '31', android: '32' } });
    });
    await tickStable(options);
    expect(options.state.active).toMatchObject({
      phase: 'ramping',
      updateIds: { ios: '31', android: '32' },
      startedAt: '2026-10-08T22:30:00.000Z',
      stepSince: '2026-10-08T22:30:00.000Z',
    });
    expect(mocks.promote).toHaveBeenCalledWith(
      expect.objectContaining({
        branch: 'production',
        iosExport: join(root, 'ios'),
        androidExport: join(root, 'android'),
      }),
    );
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    expect(readState(path).active?.updateIds).toEqual({ ios: '31', android: '32' });
  });
  it('manually starts a qualified candidate outside cadence without skipping its soak', async () => {
    const { options, root, live, client } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.operation = 'start';
    options.now = new Date('2026-10-09T09:31:00Z');
    options.clock = () => options.now;
    options.state.lastStartedDate = '2026-10-08';
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      writePromotionRecord(input.rollout.receiptPath, { updateIds: { ios: '31', android: '32' } });
    });
    await tickStable(options);
    expect(options.state.active).toMatchObject({ percentage: 5, phase: 'ramping' });
    expect(options.state.active).not.toHaveProperty('forceRelease');
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(options.state.lastStartedDate).toBe('2026-10-08');
  });
  it('forces fresh archived bytes through leased canaries to 100% in the same invocation', async () => {
    const { options, root, live, client, save } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.operation = 'force-release';
    options.expectedSha = candidateFixture().receipt.commitHash;
    options.now = new Date('2026-10-09T09:31:00Z');
    options.clock = () => options.now;
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    client.getUpdateHealth.mockRejectedValue(new Error('Health unavailable'));
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      expect(options.state.active?.forceRelease).toBe(true);
      expect(save).toHaveBeenCalled();
      writePromotionRecord(input.rollout.receiptPath, { updateIds: { ios: '31', android: '32' } });
      live.push(
        { updateId: '31', platform: 'ios', percentage: 5, controlUpdateId: '1', createdAt: options.now.toISOString() },
        {
          updateId: '32',
          platform: 'android',
          percentage: 5,
          controlUpdateId: '2',
          createdAt: options.now.toISOString(),
        },
      );
    });
    await tickStable(options);
    expect(mocks.promote).toHaveBeenCalledOnce();
    expect(client.setUpdateRolloutPercentage.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      [100, '31'],
      [100, '32'],
    ]);
    expect(client.getUpdateHealth).not.toHaveBeenCalled();
    expect(client.getUpdateHealthHistory).not.toHaveBeenCalled();
    expect(options.state.active).toBeNull();
    expect(options.state.lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
  });
  it.each(['first', 'second'])(
    'recovers a forced finish interrupted at the %s platform without health',
    async (failureAt) => {
      const { options, root, client, live } = fixture();
      options.operation = 'force-release';
      options.expectedSha = candidateFixture().receipt.commitHash;
      options.state.active!.pendingPercentage = 10;
      live[0].percentage = 10;
      const path = join(root, 'state.json');
      options.save = () => saveState(path, options.state, '201');
      writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
      const write = client.setUpdateRolloutPercentage.getMockImplementation()!;
      if (failureAt === 'second') {
        client.setUpdateRolloutPercentage.mockImplementationOnce(write);
      }
      client.setUpdateRolloutPercentage.mockRejectedValueOnce(new Error('Interrupted forced finish'));
      await expect(tickStable(options)).rejects.toThrow('Interrupted forced finish');
      expect(readState(path).active).toMatchObject({ phase: 'finishing', forceRelease: true, pendingPercentage: 10 });
      if (failureAt === 'second') {
        expect(readState(path).active?.completedPlatforms.ios).toBe(nativeUUIDs.ios);
      }
      options.operation = 'tick';
      options.expectedSha = undefined;
      client.getUpdateHealth.mockRejectedValue(new Error('Health unavailable'));
      await tickStable(options);
      expect(client.getUpdateHealth).not.toHaveBeenCalled();
      expect(options.state.active).toBeNull();
      expect(options.state.lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
      expect(readState(path).lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
    },
  );
  it('pins a forced release to the active candidate rather than the newer waiting candidate', async () => {
    const { options, root, client } = fixture();
    options.state.candidate = {
      ...candidateFixture(),
      receipt: { ...candidateFixture().receipt, commitHash: 'f'.repeat(40) },
    };
    options.operation = 'force-release';
    options.expectedSha = options.state.candidate.receipt.commitHash;
    await expect(tickStable(options)).rejects.toThrow('Expected SHA');
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    options.expectedSha = options.state.active!.candidate.receipt.commitHash;
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    await tickStable(options);
    expect(options.state.lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
    expect(options.state.candidate?.receipt.commitHash).toBe('f'.repeat(40));
  });
  it.each(['unqualified', 'expired', 'rejected', 'archive', 'control', 'percentage', 'foreign', 'missing'])(
    'force cannot bypass %s candidate safeguards',
    async (failure) => {
      const { options, root, client, live } = fixture();
      options.operation = 'force-release';
      options.expectedSha = candidateFixture().receipt.commitHash;
      const selected = options.state.active!.candidate;
      if (failure === 'unqualified') {
        selected.qaPassed = false;
      }
      if (failure === 'expired') {
        options.now = new Date('2026-12-01T09:00:00Z');
      }
      if (failure === 'rejected') {
        options.state.rejectedCommit = selected.receipt.commitHash;
      }
      if (failure === 'archive') {
        mocks.validate.mockImplementationOnce(() => {
          throw new Error('Archive hash differs');
        });
      }
      if (failure === 'control') {
        const getDetails = client.getUpdateDetails.getMockImplementation()!;
        client.getUpdateDetails.mockImplementation(async (branch, runtime, id) => {
          const details = await getDetails(branch, runtime, id);
          return id === '1' ? { ...details, updateUUID: nativeUUIDs.ios } : details;
        });
      }
      if (failure === 'percentage') {
        live[0].percentage = 25;
      }
      if (failure === 'foreign') {
        live[0].updateId = '99';
      }
      if (failure === 'missing') {
        live.splice(0, 1);
      }
      writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
      await expect(tickStable(options)).rejects.toThrow();
      expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
      expect(client.revertUpdateRollout).not.toHaveBeenCalled();
      expect(mocks.promote).not.toHaveBeenCalled();
    },
  );
  it('refuses a manual start over an active canary and a force over a reverting release', async () => {
    const { options, client } = fixture();
    options.operation = 'start';
    await expect(tickStable(options)).rejects.toThrow('already active');
    options.operation = 'force-release';
    options.expectedSha = candidateFixture().receipt.commitHash;
    options.state.active!.phase = 'reverting';
    await expect(tickStable(options)).rejects.toThrow('reverting release');
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
  });
  it('failed starts retain partial leases and can be explicitly aborted', async () => {
    const { options, root, live } = fixture();
    live.splice(0);
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    writeFileSync(join(root, 'candidate.json'), JSON.stringify(candidateFixture()));
    mocks.promote.mockImplementationOnce(async (input: { rollout: { receiptPath: string } }) => {
      writePromotionRecord(input.rollout.receiptPath, { updateIds: { ios: '31' } });
      throw new Error('Second lease unavailable');
    });
    await expect(tickStable(options)).rejects.toThrow('Second lease unavailable');
    expect(options.state.active).toMatchObject({ phase: 'starting', updateIds: { ios: '31' } });
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    expect(readState(path).active?.updateIds).toEqual({ ios: '31' });
    options.save = () => saveState(path, options.state, '202');
    await abortStable(options);
    expect(options.state.active).toBeNull();
    expect(readState(path).active).toBeNull();
  });
  it.each(['starting', 'ramping', 'finishing'] as const)(
    'clears a %s checkpoint after both heads are superseded by a critical release',
    async (phase) => {
      const { options, root, live, client, baselineIds } = fixture();
      options.state.active!.phase = phase;
      live.splice(0);
      baselineIds.ios = '77777777-7777-7777-7777-777777777777';
      baselineIds.android = '88888888-8888-8888-8888-888888888888';
      const criticalHeads = { ...baselineIds };
      options.save = () => saveState(join(root, 'state.json'), options.state, '201');
      await tickStable(options);
      expect(options.state.active).toBeNull();
      expect(options.state.candidate).toBeNull();
      expect(baselineIds).toEqual(criticalHeads);
      expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
      expect(client.revertUpdateRollout).not.toHaveBeenCalled();
      expect(mocks.promote).not.toHaveBeenCalled();
    },
  );
  it.each(['ios', 'android'] as const)(
    'manual start immediately aborts the sibling when the %s head was externally replaced',
    async (replacedPlatform) => {
      const { options, root, live, client, baselineIds } = fixture();
      options.state.active!.phase = 'starting';
      options.operation = 'start';
      options.expectedSha = options.state.active!.candidate.receipt.commitHash;
      const externalHead = '77777777-7777-7777-7777-777777777777';
      baselineIds[replacedPlatform] = externalHead;
      live.splice(
        live.findIndex((entry) => entry.platform === replacedPlatform),
        1,
      );
      const siblingId = replacedPlatform === 'ios' ? '32' : '31';
      options.save = () => saveState(join(root, 'state.json'), options.state, '201');
      await tickStable(options);
      expect(options.state.active).toBeNull();
      expect(readState(join(root, 'state.json')).active).toBeNull();
      expect(live).toEqual([]);
      expect(baselineIds[replacedPlatform]).toBe(externalHead);
      expect(client.revertUpdateRollout).toHaveBeenCalledExactlyOnceWith('production', expect.any(String), siblingId);
      expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
      expect(mocks.promote).not.toHaveBeenCalled();
    },
  );
  it('full finish refreshes only the baseline the owned release replaced', async () => {
    const { options, live } = fixture();
    options.now = new Date('2026-10-09T22:00:00Z');
    options.state.active!.percentage = 50;
    options.state.active!.stepSince = '2026-10-09T10:00:00Z';
    live.forEach((entry) => {
      entry.percentage = 50;
    });
    options.state.candidate = {
      ...candidateFixture(),
      receipt: { ...candidateFixture().receipt, commitHash: 'f'.repeat(40) },
    };
    await tickStable(options);
    expect(options.state.active).toBeNull();
    expect(options.state.lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
    expect(options.state.candidate?.receipt.baselineProductionUpdateIds).toEqual(nativeUUIDs);
  });
  it('finishes both platforms when iOS is healthy and Android has no fleet (#6524)', async () => {
    const { options, live, client } = fixture();
    options.now = new Date('2026-10-09T22:00:00Z');
    options.state.active!.percentage = 50;
    options.state.active!.stepSince = '2026-10-09T10:00:00Z';
    live.forEach((entry) => {
      entry.percentage = 50;
    });
    const androidControl = candidateFixture().receipt.baselineProductionUpdateIds.android;
    // The real shape: Android 2.6.0 still a Play draft, canary 0 devices, control 1. Judged by the real judgeCanary.
    client.getUpdateHealth.mockImplementation(async (ids: string[]) => {
      return Object.fromEntries(
        ids.map((id) => {
          const resolveFixtureDeviceHealth = () => {
            if (id === nativeUUIDs.android) {
              return {
                devicesOnUpdate: 0,
                successfulDevices: 0,
                faultyDevices: 0,
              };
            }
            if (id === androidControl) {
              return {
                devicesOnUpdate: 1,
                successfulDevices: 1,
                faultyDevices: 0,
              };
            }
            return {
              devicesOnUpdate: 20,
              successfulDevices: 20,
              faultyDevices: 0,
            };
          };
          return [id, resolveFixtureDeviceHealth()];
        }),
      );
    });
    client.getUpdateHealthHistory.mockImplementation(async (ids: string[]) => ({
      source: 'snapshots',
      latest: Object.fromEntries(ids.map((id) => [id, { updateIssues: 0, runtimeIssues: 0 }])),
    }));
    await tickStable(options);
    const finished = client.setUpdateRolloutPercentage.mock.calls
      .filter(([, , percentage]) => percentage === 100)
      .map(([, , , id]) => id);
    expect(finished.sort()).toEqual(['31', '32']);
    expect(options.state.active).toBeNull();
    expect(options.state.lastCompletedCommit).toBe(candidateFixture().receipt.commitHash);
    expect(options.log).toHaveBeenCalledWith(expect.stringContaining('android has no fleet to judge'));
  });
  it.each([
    ['a launch issue in the snapshot history', 'snapshots', 1],
    ["zero issues from the degraded 'state' history", 'state', 0],
  ])('holds the last canary step when the no-fleet Android canary has %s', async (_label, source, updateIssues) => {
    const { options, live, client } = fixture();
    options.now = new Date('2026-10-09T22:00:00Z');
    options.state.active!.percentage = 50;
    options.state.active!.stepSince = '2026-10-09T10:00:00Z';
    live.forEach((entry) => {
      entry.percentage = 50;
    });
    const androidControl = candidateFixture().receipt.baselineProductionUpdateIds.android;
    // Same no-fleet shape as the finishing case (canary 0, control 1), so only the issue counters decide.
    client.getUpdateHealth.mockImplementation(async (ids: string[]) => {
      return Object.fromEntries(
        ids.map((id) => {
          const resolveFixtureControlHealth = () => {
            if (id === nativeUUIDs.android) {
              return {
                devicesOnUpdate: 0,
                successfulDevices: 0,
                faultyDevices: 0,
              };
            }
            if (id === androidControl) {
              return {
                devicesOnUpdate: 1,
                successfulDevices: 1,
                faultyDevices: 0,
              };
            }
            return {
              devicesOnUpdate: 20,
              successfulDevices: 20,
              faultyDevices: 0,
            };
          };
          return [id, resolveFixtureControlHealth()];
        }),
      );
    });
    client.getUpdateHealthHistory.mockImplementation(async (ids: string[]) => ({
      source,
      latest: Object.fromEntries(ids.map((id) => [id, { updateIssues, runtimeIssues: 0 }])),
    }));
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      100,
      expect.anything(),
    );
    expect(options.state.active).not.toBeNull();
  });
  it('hotfix interruption preserves its head and reverts only the remaining owned platform', async () => {
    const { options, live, baselineIds, client } = fixture();
    live.splice(0, 1);
    baselineIds.ios = '77777777-7777-7777-7777-777777777777';
    await tickStable(options);
    expect(options.state.active).toBeNull();
    expect(client.revertUpdateRollout).toHaveBeenCalledTimes(1);
    expect(client.revertUpdateRollout.mock.calls[0][2]).toBe('32');
    expect(baselineIds.ios).toBe('77777777-7777-7777-7777-777777777777');
  });
  it('abort refuses a completed platform still serving the partially finished candidate', async () => {
    const { options, live, baselineIds, client } = fixture();
    live.splice(0, 1);
    options.state.active!.phase = 'finishing';
    baselineIds.ios = nativeUUIDs.ios;
    await expect(abortStable(options)).rejects.toThrow('Restore the completed ios');
    expect(client.revertUpdateRollout).not.toHaveBeenCalled();
    expect(options.state.active?.phase).toBe('finishing');
  });
  it('planning observes but never writes or saves', async () => {
    const { options, client, save } = fixture();
    options.apply = false;
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(mocks.promote).not.toHaveBeenCalled();
  });
  it('rejects an unowned rollout on any runtime', async () => {
    const { options, live, client } = fixture();
    live[0].updateId = '999';
    await expect(tickStable(options)).rejects.toThrow('Unowned rollout');
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
  });
  it('does not write with missing health even at a due step', async () => {
    const { options, client } = fixture();
    client.getUpdateHealth.mockResolvedValue({});
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).not.toHaveBeenCalled();
  });
  it('step clocks start after both slow writes and never leapfrog', async () => {
    const { options, client } = fixture();
    options.clock = () => new Date('2026-10-09T03:30:00Z');
    await tickStable(options);
    expect(options.state.active?.percentage).toBe(10);
    expect(options.state.active?.stepSince).toBe('2026-10-09T03:30:00.000Z');
    options.now = new Date('2026-10-09T07:29:59Z');
    await tickStable(options);
    expect(client.setUpdateRolloutPercentage).toHaveBeenCalledTimes(2);
  });
  it('partial raise resumes exactly the intended step, then resets the full timer', async () => {
    const { options, client, live } = fixture();
    const write = client.setUpdateRolloutPercentage.getMockImplementation()!;
    client.setUpdateRolloutPercentage
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error('Android write unavailable'));
    await expect(tickStable(options)).rejects.toThrow('Android write unavailable');
    expect(live[0].percentage).toBe(10);
    expect(options.state.active?.pendingPercentage).toBe(10);
    expect(
      options.state.notifications?.pending
        .filter((event) => event.kind === 'rollout-increased')
        .map((event) => event.platform),
    ).toEqual(['ios']);
    options.now = new Date('2026-10-09T02:30:00Z');
    options.clock = () => options.now;
    await tickStable(options);
    expect(options.state.active?.percentage).toBe(10);
    expect(options.state.active?.pendingPercentage).toBeNull();
    expect(options.state.active?.stepSince).toBe('2026-10-09T02:30:00.000Z');
    expect(
      options.state.notifications?.pending
        .filter((event) => event.kind === 'rollout-increased')
        .map((event) => event.platform),
    ).toEqual(['ios', 'android']);
  });
  it('unhealthy on either platform reverts both recorded IDs', async () => {
    const { options, client } = fixture();
    client.getUpdateHealth.mockImplementation(async (ids) =>
      Object.fromEntries(ids.map((id) => [id, { devicesOnUpdate: 10, successfulDevices: 0, faultyDevices: 10 }])),
    );
    await tickStable(options);
    expect(client.revertUpdateRollout).toHaveBeenCalledTimes(2);
    expect(options.state.active).toBeNull();
    expect(options.state.rejectedCommit).toBe(candidateFixture().receipt.commitHash);
  });
  it('unhealthy after a partial raise clears its pending step before persisting and reverting', async () => {
    const { options, client, root, live } = fixture();
    options.state.active!.pendingPercentage = 10;
    live[0].percentage = 10;
    options.save = () => saveState(join(root, 'state.json'), options.state, '201');
    client.getUpdateHealth.mockImplementation(async (ids) =>
      Object.fromEntries(ids.map((id) => [id, { devicesOnUpdate: 10, successfulDevices: 0, faultyDevices: 10 }])),
    );
    await tickStable(options);
    expect(client.revertUpdateRollout).toHaveBeenCalledTimes(2);
    expect(readState(join(root, 'state.json')).active).toBeNull();
  });
  it('partial revert persists completion and refuses a subsequent external hotfix', async () => {
    const { options, client, baselineIds } = fixture();
    options.state.active!.phase = 'reverting';
    const write = client.revertUpdateRollout.getMockImplementation()!;
    client.revertUpdateRollout.mockImplementationOnce(write).mockRejectedValueOnce(new Error('Android unavailable'));
    await expect(tickStable(options)).rejects.toThrow('Android unavailable');
    expect(options.state.active?.completedPlatforms.ios).toBe(baselineIds.ios);
    baselineIds.ios = '77777777-7777-7777-7777-777777777777';
    await expect(tickStable(options)).rejects.toThrow('completed head changed');
    expect(client.revertUpdateRollout).toHaveBeenCalledTimes(2);
  });
  it('partial finish refuses the other platform after a completed head changes', async () => {
    const { options, client, live, baselineIds } = fixture();
    options.now = new Date('2026-10-09T22:00:00Z');
    options.state.active!.percentage = 50;
    options.state.active!.stepSince = '2026-10-09T10:00:00Z';
    live.forEach((entry) => {
      entry.percentage = 50;
    });
    const write = client.setUpdateRolloutPercentage.getMockImplementation()!;
    client.setUpdateRolloutPercentage
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error('Android unavailable'));
    await expect(tickStable(options)).rejects.toThrow('Android unavailable');
    expect(options.state.active?.phase).toBe('finishing');
    expect(options.state.active?.completedPlatforms.ios).toBe(nativeUUIDs.ios);
    baselineIds.ios = '77777777-7777-7777-7777-777777777777';
    await expect(tickStable(options)).rejects.toThrow('owned rollout disappeared');
    expect(client.setUpdateRolloutPercentage).toHaveBeenCalledTimes(2);
  });
  it('stale production invalidates a prepared candidate before active state or a lease', async () => {
    const { options, baselineIds } = fixture();
    options.state.active = null;
    options.state.candidate = candidateFixture();
    options.now = new Date('2026-10-08T22:00:00Z');
    baselineIds.ios = nativeUUIDs.ios;
    options.client.getUpdateRollout = vi.fn(async () => ({ active: false, updates: [] }));
    writeFileSync(join(options.stagePath, 'candidate.json'), JSON.stringify(candidateFixture()));
    await tickStable(options);
    expect(mocks.promote).not.toHaveBeenCalled();
    expect(options.state.active).toBeNull();
    expect(options.state.candidate).toBeNull();
    expect(options.state.rejectedCommit).toBe(candidateFixture().receipt.commitHash);
  });
});
describe('checkpoint file and command safety', () => {
  it('retains validated ownership under the new run producer when admin initialization fails', () => {
    const { root, options } = fixture();
    options.state.candidate = candidateFixture();
    options.state.candidate.receipt.commitHash = 'f'.repeat(40);
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    const execution = invokeWithoutAdmin(path, root);
    expect(execution.status).toBe(1);
    expect(execution.stderr).toContain('Set OTA_ADMIN_EMAIL and OTA_ADMIN_PASSWORD');
    const retained = readState(path);
    expect(retained.checkpointRunId).toBe('202');
    expect(retained.active).toEqual(options.state.active);
    expect(retained.candidate).toEqual(options.state.candidate);
  });
  it('retains an initial checkpoint after a proven first run even when admin initialization fails', () => {
    const { root } = fixture();
    const path = join(root, 'state.json');
    const execution = invokeWithoutAdmin(path, root, { loadedProducer: '0' });
    expect(execution.status).toBe(1);
    expect(execution.stderr).toContain('Set OTA_ADMIN_EMAIL and OTA_ADMIN_PASSWORD');
    expect(readState(path)).toMatchObject({
      ...initialStableState(),
      checkpointRunId: '202',
      notifications: {
        pending: [expect.objectContaining({ kind: 'failed' })],
        sent: [],
      },
    });
  });
  it.each([
    { overrides: { ref: 'refs/heads/other' }, error: 'Only trusted main can apply' },
    { overrides: { loadedProducer: '199' }, error: 'Checkpoint producer differs' },
    { overrides: { attempt: '2' }, error: 'Dispatch a new controller run' },
    { overrides: { apply: false }, error: 'Set OTA_ADMIN_EMAIL and OTA_ADMIN_PASSWORD' },
  ])('does not relabel a refused or read-only checkpoint: $error', ({ overrides, error }) => {
    const { root, options } = fixture();
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    const original = readFileSync(path, 'utf8');
    const execution = invokeWithoutAdmin(path, root, overrides);
    expect(execution.status).toBe(1);
    expect(execution.stderr).toContain(error);
    expect(readFileSync(path, 'utf8')).toBe(original);
  });
  it('requires explicit apply and rejects unknown/repeated flags', () => {
    expect(parseStableArgs(['tick', '--state', 'state.json', '--stage', 'stage']).apply).toBe(false);
    expect(() => parseStableArgs(['tick', '--state', 'state.json', '--stage', 'stage', '--force'])).toThrow();
    expect(() => parseStableArgs(['tick', '--state', 'one', '--state', 'two', '--stage', 'stage'])).toThrow();
  });
  it('requires an explicit full commit pin for force and refuses pins on unrelated commands', () => {
    const paths = ['--state', 'state.json', '--stage', 'stage'];
    expect(() => parseStableArgs(['force-release', ...paths])).toThrow('--expected-sha');
    expect(() => parseStableArgs(['force-release', ...paths, '--expected-sha', 'abc123'])).toThrow('full lowercase');
    expect(() => parseStableArgs(['tick', ...paths, '--expected-sha', 'a'.repeat(40)])).toThrow('only supported');
    expect(parseStableArgs(['force-release', ...paths, '--expected-sha', 'a'.repeat(40)]).apply).toBe(false);
    expect(parseStableArgs(['start', ...paths, '--apply']).command).toBe('start');
  });
  it('retains and reverts a prior-main v1 checkpoint without export hash manifests', async () => {
    const { root, options, client } = fixture();
    options.state.candidate = candidateFixture();
    options.state.candidate.receipt.commitHash = 'f'.repeat(40);
    for (const candidate of [options.state.candidate, options.state.active!.candidate]) {
      for (const platform of ['ios', 'android'] as const) {
        delete candidate.receipt.platforms[platform].fileHashes;
      }
    }
    const path = join(root, 'state.json');
    saveState(path, options.state, '201');
    const original = readFileSync(path, 'utf8');
    options.state = readState(path);
    expect(options.state.active?.updateIds).toEqual({ ios: '31', android: '32' });
    expect(options.state.candidate?.receipt.commitHash).toBe('f'.repeat(40));
    saveState(path, options.state, '201');
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(original).not.toContain('fileHashes');
    await abortStable(options);
    expect(client.revertUpdateRollout).toHaveBeenCalledTimes(2);
    expect(options.state.active).toBeNull();
    expect(mocks.promote).not.toHaveBeenCalled();
  });
  it('atomically round-trips a validated checkpoint and rejects corrupt files', () => {
    const { root } = fixture();
    const path = join(root, 'state.json');
    const state = initialStableState();
    saveState(path, state, '201');
    expect(readState(path).checkpointRunId).toBe('201');
    writeFileSync(path, '{broken');
    expect(() => readState(path)).toThrow();
    expect(readFileSync(path, 'utf8')).toBe('{broken');
  });
});
