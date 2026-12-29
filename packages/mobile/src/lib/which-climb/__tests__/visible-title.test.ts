import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureMutationQueueTable,
  markScopeDownloadComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import {
  insertClimb,
  LOCAL_OWNER,
  type ClimbFixture,
} from '../../../db/queries/__tests__/search-climbs-local-fixtures';
import { listLitHoldTargets, searchFrameTitle } from '../lit-holds';
import { titlePhrases, titleScore } from '../title-phrases';

const phone = vi.hoisted(() => ({
  db: null as TestSqliteDb | null,
  viewer: '',
  generation: 1,
  enabled: [] as string[],
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => phone.db }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../../../settings/hooks', () => ({ getSetting: () => phone.enabled }));
vi.mock('../../../settings/offline-boards', () => ({ getOfflineBoards: () => [] }));
vi.mock('../../local-user-id', () => ({ readLocalUserId: async () => phone.viewer }));

describe('reading a climb name from a caption', () => {
  it('uses quotes, grades, angles and consecutive lines, keeping versions inside names', () => {
    for (const lines of [
      ['Not Sandbagged v2 V9 @ 50°'],
      ['“Not Sandbagged v2” V9 @ 50°'],
      ['Not Sandbagged v2 🗿 V9 @ 50°'],
      ['Not Sandbagged v2', 'V9 @ 50°'],
    ]) {
      const phrases = titlePhrases(lines);
      expect(titleScore(phrases, 'not sandbagged v2🗿')).toBeGreaterThan(0);
      expect(titleScore(phrases, 'not sandbagged')).toBe(0);
    }
    expect(titleScore(titlePhrases(['Slow', 'Ríver V6 7A']), 'slow river')).toBeGreaterThan(0);
    expect(titleScore(titlePhrases(['V6 “Déjà vu” @ 40°']), 'deja vu')).toBeGreaterThan(0);
  });
  it('requires clear evidence for short names and one-character corrections', () => {
    expect(titleScore(titlePhrases(['Long winding r0ad V6']), 'Long winding road')).toBeGreaterThan(0);
    expect(titleScore(titlePhrases(['Long winding r0ad']), 'Long winding road')).toBe(0);
    expect(titleScore(titlePhrases(['Chalk V8']), 'Chock')).toBe(0);
    expect(titleScore(titlePhrases(['Chalk']), 'Chalk')).toBe(0);
    expect(titlePhrases(['Kilter Board', 'MoonBoard', 'Instagram', '@climbing', 'Lemur', '30°'])).toEqual([]);
    expect(titlePhrases(Array.from({ length: 64 }, (_, index) => 'Example climb ' + index))).toHaveLength(12);
  });
});

describe('searching the local catalogue by visible name', () => {
  let db: TestSqliteDb;
  const save = (uuid: string, name: string, changes?: Partial<ClimbFixture>) =>
    insertClimb(db, { uuid, name, boardType: 'moonboard', layoutId: 4, frames: 'p1r42p23r43p198r44', ...changes });
  beforeEach(async () => {
    phone.db = db = createTestDatabase();
    phone.viewer = LOCAL_OWNER;
    phone.enabled = ['moonboard:4:1'];
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
    await markScopeDownloadComplete(db, phone.enabled[0]);
    await save('aaa', 'Start Afresh');
  });
  afterEach(() => db.close());

  it('retains exact names ahead of 200 other climbs with the same prefix', async () => {
    for (let index = 0; index < 201; index++) {
      await save('other-' + index, 'Start somewhere ' + index);
    }
    const [target] = await listLitHoldTargets();
    const match = await searchFrameTitle(target, ['START AFRESH V5']);
    expect(match?.climb.uuid).toBe('aaa');
    expect(match).not.toHaveProperty('exact');
    expect(match).not.toHaveProperty('missingIds');
  });
  it('matches apostrophes, treats wildcards literally and checks every placement', async () => {
    await save('name', "O'Neil");
    await save('plain', 'deja vu');
    await save('bad', 'Bad holds', { frames: 'p1r42p23r43p999r44' });
    await save('role', 'Bad roles', { frames: 'p1r42p23r43p198r99' });
    await save('hidden', 'Hidden one', { isHidden: 1 });
    await save('draft', 'Work in progress', { isDraft: 1 });
    await save('other', 'Other wall', { layoutId: 6 });
    const [target] = await listLitHoldTargets();
    expect((await searchFrameTitle(target, ['O’Neil V4']))?.climb.uuid).toBe('name');
    expect((await searchFrameTitle(target, ['V6 “Déjà vu” @ 40°']))?.climb.uuid).toBe('plain');
    for (const name of ['Star%_resh', 'Bad holds', 'Bad roles', 'Hidden one', 'Work in progress', 'Other wall']) {
      expect(await searchFrameTitle(target, [name + ' V4'])).toBeNull();
    }
  });
  it('rechecks the download and account even for an exact title', async () => {
    const [target] = await listLitHoldTargets();
    const search = () => searchFrameTitle(target, ['Start Afresh']);
    phone.enabled = [];
    expect(await search()).toBeNull();
    phone.enabled = ['moonboard:4:1'];
    phone.viewer = 'another-device-user';
    expect(await search()).toBeNull();
    phone.viewer = LOCAL_OWNER;
    phone.generation++;
    expect(await search()).toBeNull();
  });
});
