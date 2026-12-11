import { beforeEach, describe, expect, it, vi } from 'vitest';
import { announceCriticalStagedOta } from '../mobile-ota-critical-announce';

const mocks = vi.hoisted(() => ({
  readEvidence: vi.fn(),
  verify: vi.fn(),
  publish: vi.fn(),
  preflight: vi.fn(),
}));
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  readFileSync: mocks.readEvidence,
}));
vi.mock('../mobile-ota-promote-staged.ts', () => ({ preflightStagedPromotion: mocks.preflight }));
vi.mock('../mobile-ota-promote.ts', () => ({ verifyServedExport: mocks.verify }));
vi.mock('../lib/critical-ota-announcement.ts', () => ({ publishCriticalOtaAnnouncements: mocks.publish }));

const options = {
  stage: 'restored-stage',
  sourceSha: 'f'.repeat(40),
  manifestUrl: 'https://updates.example/manifest',
  repository: 'boardsesh/boardsesh',
  token: 'github-token',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readEvidence.mockReturnValue(JSON.stringify({ status: 'complete', sourceSha: options.sourceSha }));
  mocks.preflight.mockReturnValue({
    receipt: { platforms: { ios: { runtimeVersion: 'a'.repeat(40) }, android: { runtimeVersion: 'b'.repeat(40) } } },
    exports: { ios: { platform: 'ios' }, android: { platform: 'android' } },
  });
  mocks.verify.mockImplementation(async (_url: string, exported: { platform: string }) =>
    exported.platform === 'ios' ? 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' : '11111111-2222-4333-8444-555555555555',
  );
  mocks.publish.mockResolvedValue(undefined);
});

describe('announcement-only critical recovery', () => {
  it('requires completed evidence for the exact source before any network read or announcement', async () => {
    for (const evidence of [
      null,
      { status: 'promoting', sourceSha: options.sourceSha },
      { status: 'complete', sourceSha: 'e'.repeat(40) },
    ]) {
      mocks.readEvidence.mockReturnValue(JSON.stringify(evidence));
      await expect(announceCriticalStagedOta(options)).rejects.toThrow('completed critical publication');
    }
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it('reverifies both frozen exports and announces their live UUIDs without publishing an OTA', async () => {
    await announceCriticalStagedOta(options);
    expect(mocks.preflight).toHaveBeenCalledWith(options.stage, options.sourceSha);
    expect(mocks.verify).toHaveBeenCalledTimes(2);
    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: options.repository,
        sourceSha: options.sourceSha,
        announcements: [
          expect.objectContaining({
            platform: 'ios',
            runtimeVersion: 'a'.repeat(40),
            updateId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          }),
          expect.objectContaining({
            platform: 'android',
            runtimeVersion: 'b'.repeat(40),
            updateId: '11111111-2222-4333-8444-555555555555',
          }),
        ],
      }),
    );
  });
  it('writes no notification if either platform was superseded or rolled back', async () => {
    mocks.verify.mockRejectedValueOnce(new Error('iOS production bundle hash differs from stage'));
    await expect(announceCriticalStagedOta(options)).rejects.toThrow('differs from stage');
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});
