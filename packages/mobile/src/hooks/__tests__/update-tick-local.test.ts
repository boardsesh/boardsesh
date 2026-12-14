import { it, expect, vi } from 'vitest';
import { db, notifyOutboxChangedMock } from './offline-mutation-fixture';
import { peekPending, runMigrations, stampLocalUserId, writeLocalClimbOpinion } from '@boardsesh/offline-sync';
import { readClimbOpinionLocal } from '../../db/queries/get-climb-opinion-local';
import { updateTickLocal, hasPendingTickWrite } from '../../offline/update-tick-local';

vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));

const key = { boardType: 'kilter', climbUuid: 'climb', angle: 40 };
const now = '2026-11-02T00:00:00Z';

async function seed() {
  await stampLocalUserId(db, 'owner');
  await db.execAsync(`INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at)
    VALUES ('old','owner','kilter','climb',40,'send',1,17,'2025-01-01T00:00:00Z');`);
  await writeLocalClimbOpinion(
    db,
    'owner',
    { ...key, qualityEdited: true, quality: 4, difficultyEdited: true, difficulty: 22 },
    now,
  );
}

it('queues a clear on an older tick and preserves the untouched current grade across restart', async () => {
  await seed();
  const input = { qualityEdited: true, quality: null, difficultyEdited: false, difficulty: 17, opinionAt: now };
  const edited = await updateTickLocal(db, 'owner', { uuid: 'old', input });
  expect(edited).toMatchObject({ quality: null, difficulty: 17, currentOpinion: { quality: null, difficulty: 22 } });
  expect(await hasPendingTickWrite(db, 'old')).toBe(true);
  expect(notifyOutboxChangedMock).toHaveBeenCalledOnce();
  await runMigrations(db);
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: null, difficulty: 22 });
  const pending = await peekPending(db, 10);
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({ operation: 'update', entity_key: 'old' });
  expect(JSON.parse(pending[0].payload)).toMatchObject({ ...key, ...input, uuid: 'old' });
  await updateTickLocal(db, 'owner', {
    uuid: 'old',
    input: { comment: 'Updated', qualityEdited: false, difficultyEdited: false },
  });
  expect(await peekPending(db, 10)).toHaveLength(1);
  expect(await db.getFirstAsync('SELECT depends_on_key FROM pending_mutations ORDER BY id DESC LIMIT 1')).toMatchObject(
    { depends_on_key: pending[0].idempotency_key },
  );
});

it('keeps the old vote when another tick remains, without transferring a snapshot to another angle', async () => {
  await seed();
  await db.execAsync(
    "INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle) VALUES ('new','owner','kilter','climb',40)",
  );
  await updateTickLocal(db, 'owner', {
    uuid: 'old',
    input: { angle: 30, quality: 1, difficulty: 17, qualityEdited: false, difficultyEdited: false },
  });
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: 4, difficulty: 22 });
  expect(await readClimbOpinionLocal(db, 'owner', { ...key, angle: 30 })).toBeNull();
});

it('declines an edit made across accounts', async () => {
  await seed();
  await expect(
    updateTickLocal(db, 'other', { uuid: 'old', input: { difficultyEdited: true, difficulty: null } }),
  ).rejects.toThrow('Account changed');
  expect(await hasPendingTickWrite(db, 'old')).toBe(false);
});
