import { expect, it, vi } from 'vitest';
import type { PipelinePorts } from '../ports';

// Load the actual Android pipeline wiring. A JS update can land on a phone with an older native module.
const phone = vi.hoisted(() => ({ reader: true, cutter: true }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: { currentState: 'active' } }));
vi.mock('expo-battery', () => ({ isLowPowerModeEnabledAsync: async () => false }));
vi.mock('expo-crypto', () => ({ randomUUID: vi.fn() }));
vi.mock('expo-file-system', () => ({ Paths: {} }));
vi.mock('../../../../../modules/video-intake/src', () => ({ videoIntake: null }));
vi.mock('../../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));
vi.mock('../../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => phone.cutter }));
vi.mock('../../../../../modules/attempt-storage/src', () => ({
  attemptStorage: { reserveEnding: vi.fn(), cancelEnding: vi.fn(), reviewTurns: vi.fn() },
}));
vi.mock('../../../../db', () => ({}));
vi.mock('../../../../db/queries/video-ticks-local', () => ({}));
vi.mock('../../../video-post/video-posts', () => ({ videoPosts: { isPosting: vi.fn() } }));
vi.mock('../../changes', () => ({ subscribeArchive: vi.fn() }));
vi.mock('../../cloud-downloads', () => ({ cloudDownloads: vi.fn() }));
vi.mock('../../ending-scan-engine', () => ({ canCheckEndings: () => phone.reader, endingScan: {} }));
vi.mock('../../import-job', () => ({ reserve: 0 }));
vi.mock('../../picked-copies', () => ({ releaseJobsWith: vi.fn(), reopenAssetsWith: vi.fn() }));
vi.mock('../../read-ending', () => ({ readTurns: vi.fn() }));
vi.mock('../../session-log-names', () => ({ readSessionLogNames: vi.fn() }));
vi.mock('../../use-archive', () => ({ currentArchive: vi.fn() }));
vi.mock('../engine', () => ({ createImportPipeline: vi.fn() }));

it.each([
  { reader: true, cutter: true },
  { reader: true, cutter: false },
  { reader: false, cutter: true },
  { reader: false, cutter: false },
])('selects Android import checks from native support %o', async ({ reader, cutter }) => {
  vi.resetModules();
  Object.assign(phone, { reader, cutter });
  const { createImportPipeline } = await import('../engine');
  await import('../pipeline');
  const { check }: PipelinePorts = vi.mocked(createImportPipeline).mock.lastCall![0];
  expect(!!check?.scan).toBe(reader);
  expect(!!check?.turns).toBe(reader && cutter);
});
