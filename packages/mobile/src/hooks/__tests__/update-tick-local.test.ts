import { it, expect, onTestFinished, vi } from 'vitest';
import { GET_MY_CLIMB_OPINION, type UpdateTickVariables } from '@boardsesh/graphql/operations';
import type { QueryClient } from '@tanstack/react-query';
import { db, notifyOutboxChangedMock } from './offline-mutation-fixture';
import { readActivityTicksLocal } from '../../db/queries/get-activity-ticks-local';
import {
  getDeadLetters,
  markUserDataComplete,
  peekPending,
  retryDeadLetter,
  runMigrations,
  stampLocalUserId,
  writeSyncedClimbOpinion,
} from '@boardsesh/offline-sync';
import * as authStore from '../../lib/auth-store';
import { drainMutationQueue } from '../../offline/offline-sync-adapter';
import { readClimbOpinionLocal } from '../../db/queries/get-climb-opinion-local';
import { updateTickLocal, hasPendingTickWrite } from '../../offline/update-tick-local';

vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));

const key = { boardType: 'kilter', climbUuid: 'climb', angle: 40 };
const now = '2026-11-02T00:00:00Z';

async function seed() {
  await stampLocalUserId(db, 'owner');
  await db.execAsync(`INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at)
    VALUES ('old','owner','kilter','climb',40,'send',1,17,'2025-01-01T00:00:00Z');`);
  await writeSyncedClimbOpinion(db, 'owner', {
    ...key,
    quality: 4,
    difficulty: 22,
    ratingUpdatedAt: now,
    difficultyUpdatedAt: now,
  });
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

it('keeps a matching but independent tick and the original angle vote', async () => {
  await seed();
  await markUserDataComplete(db);
  await db.execAsync(`INSERT INTO boardsesh_ticks
      (uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at)
    SELECT 'independent', user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at
    FROM boardsesh_ticks WHERE uuid = 'old';
    UPDATE boardsesh_ticks SET mutation_group_uuid=uuid`);
  expect(await readActivityTicksLocal(db, 'owner')).toHaveLength(2);
  await updateTickLocal(db, 'owner', { uuid: 'old', input: { angle: 30 } });
  expect(await db.getFirstAsync("SELECT angle FROM boardsesh_ticks WHERE uuid='independent'")).toEqual({ angle: 40 });
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: 4, difficulty: 22 });
});

it('edits only the addressed copy when an old link targets a hidden tick', async () => {
  await seed();
  await db.execAsync(`INSERT INTO boardsesh_ticks
      (uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at)
    SELECT 'hidden', user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at
    FROM boardsesh_ticks WHERE uuid = 'old';
    UPDATE boardsesh_ticks SET mutation_group_uuid='old'`);
  await updateTickLocal(db, 'owner', { uuid: 'hidden', input: { angle: 30 } });
  expect(await db.getFirstAsync("SELECT angle FROM boardsesh_ticks WHERE uuid='old'")).toEqual({ angle: 40 });
  expect(await db.getFirstAsync("SELECT angle FROM boardsesh_ticks WHERE uuid='hidden'")).toEqual({ angle: 30 });
});

it.each(['send', 'flash'])('moves both copies of a %s together and clears only the vacated angle', async (status) => {
  await seed();
  await markUserDataComplete(db);
  await db.runAsync("UPDATE boardsesh_ticks SET status = ? WHERE uuid = 'old'", [status]);
  await db.execAsync(`INSERT INTO boardsesh_ticks
      (uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at, climb_revision)
    SELECT 'twin', user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at, 5
    FROM boardsesh_ticks WHERE uuid = 'old'
    UNION ALL
    SELECT 'foreign', 'other', board_type, climb_uuid, angle, status, quality, difficulty, climbed_at, 5
    FROM boardsesh_ticks WHERE uuid = 'old';
    UPDATE boardsesh_ticks SET mutation_group_uuid='old'`);
  const input = {
    status: 'attempt' as const,
    angle: 30,
    quality: 5,
    qualityEdited: true,
    difficultyEdited: false,
    comment: 'Good finish',
  };
  await updateTickLocal(db, 'owner', { uuid: 'old', input });
  expect(await db.getAllAsync('SELECT uuid, angle, quality, comment FROM boardsesh_ticks ORDER BY uuid')).toEqual([
    { uuid: 'foreign', angle: 40, quality: 1, comment: null },
    { uuid: 'old', angle: 30, quality: 5, comment: 'Good finish' },
    { uuid: 'twin', angle: 30, quality: 5, comment: 'Good finish' },
  ]);
  expect(await readActivityTicksLocal(db, 'owner')).toEqual([
    expect.objectContaining({ angle: 30, status: 'attempt' }),
  ]);
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: null, difficulty: null });
  expect(await readClimbOpinionLocal(db, 'owner', { ...key, angle: 30 })).toMatchObject({
    quality: 5,
    difficulty: null,
  });
  const pending = await peekPending(db, 10);
  expect(pending).toHaveLength(1);
  expect(JSON.parse(pending[0].payload)).toMatchObject({ uuid: 'old', twinUuids: ['twin'], vacatedAngle: 40 });
  await runMigrations(db);
  expect(await hasPendingTickWrite(db, 'twin')).toBe(true);
  expect(await hasPendingTickWrite(db, 'foreign')).toBe(false);
  await updateTickLocal(db, 'owner', { uuid: 'twin', input: { comment: 'Revised' } });
  const second = await db.getFirstAsync<{ entity_key: string; depends_on_key: string; payload: string }>(
    'SELECT entity_key, depends_on_key, payload FROM pending_mutations ORDER BY id DESC LIMIT 1',
  );
  expect(second).toMatchObject({ entity_key: 'old', depends_on_key: pending[0].idempotency_key });
  expect(JSON.parse(second!.payload)).toMatchObject({ uuid: 'old', twinUuids: ['twin'], comment: 'Revised' });
  expect(await readActivityTicksLocal(db, 'owner')).toHaveLength(1);
  expect(await db.getAllAsync("SELECT comment FROM boardsesh_ticks WHERE user_id = 'owner'")).toEqual([
    { comment: 'Revised' },
    { comment: 'Revised' },
  ]);
});

it('leaves different snapshots and attempts at the same instant independent', async () => {
  await seed();
  await markUserDataComplete(db);
  await db.execAsync(`INSERT INTO boardsesh_ticks
    (uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, climbed_at, comment) VALUES
    ('comment', 'owner', 'kilter', 'climb', 40, 'send', 1, 17, '2025-01-01T00:00:00Z', ''),
    ('attempt-a', 'owner', 'kilter', 'climb', 40, 'attempt', 1, 17, '2025-01-01T00:00:00Z', NULL),
    ('attempt-b', 'owner', 'kilter', 'climb', 40, 'attempt', 1, 18, '2025-01-01T00:00:00Z', NULL)`);
  expect(await readActivityTicksLocal(db, 'owner')).toHaveLength(4);
  await updateTickLocal(db, 'owner', { uuid: 'old', input: { angle: 30 } });
  await updateTickLocal(db, 'owner', { uuid: 'attempt-a', input: { angle: 25 } });
  expect(await db.getAllAsync('SELECT uuid FROM boardsesh_ticks WHERE angle = 40 ORDER BY uuid')).toEqual([
    { uuid: 'attempt-b' },
    { uuid: 'comment' },
  ]);
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: 4, difficulty: 22 });
});

it('declines an edit made across accounts', async () => {
  await seed();
  await expect(
    updateTickLocal(db, 'other', { uuid: 'old', input: { difficultyEdited: true, difficulty: null } }),
  ).rejects.toThrow('Account changed');
  expect(await hasPendingTickWrite(db, 'old')).toBe(false);
});

it('keeps the historical grade through a note edit when opinion reads are off', async () => {
  await seed();
  await db.execAsync("INSERT INTO sync_meta(key,value) VALUES ('checkpoint:climb-opinions-mode','off')");
  const edited = await updateTickLocal(db, 'owner', { uuid: 'old', input: { comment: 'Foot swap' } });
  expect(edited).toMatchObject({ difficulty: 17, currentOpinion: null });
});

it('requires retry before correction so the older edit chain cannot overwrite it', async () => {
  await seed();
  const edit = (comment: string) => updateTickLocal(db, 'owner', { uuid: 'old', input: { comment } });
  await edit('First');
  await edit('Second');
  const [root] = await peekPending(db);
  await db.runAsync(
    "UPDATE pending_mutations SET status='dead_letter', retry_count=max_retries, last_error='Server unavailable' WHERE id=?",
    [root.id],
  );
  expect(await hasPendingTickWrite(db, 'old')).toBe(true);
  await expect(edit('Correction')).rejects.toThrow('Retry the rejected tick');
  expect(await db.getFirstAsync('SELECT comment FROM boardsesh_ticks')).toEqual({ comment: 'Second' });

  await retryDeadLetter(db, root.id);
  await edit('Correction');
  for (const comment of ['First', 'Second', 'Correction']) {
    const [next] = await peekPending(db);
    expect(JSON.parse(next.payload)).toMatchObject({ comment });
    await db.runAsync('DELETE FROM pending_mutations WHERE id=?', [next.id]);
  }
  await retryDeadLetter(db, root.id);
  expect(await peekPending(db)).toEqual([]);
  expect(await db.getFirstAsync('SELECT comment FROM boardsesh_ticks')).toEqual({ comment: 'Correction' });
});

it('restores the last accepted tick after rejection without waiting for a new sync page', async () => {
  await seed();
  await db.execAsync(`INSERT INTO sync_meta (key,value) VALUES ('checkpoint:boardsesh_ticks','current');
    UPDATE boardsesh_ticks SET status='attempt', updated_at='2025-01-02T00:00:00Z'`);
  const original = await db.getFirstAsync('SELECT * FROM boardsesh_ticks');
  await updateTickLocal(db, 'owner', {
    uuid: 'old',
    input: {
      boardUuid: 'unavailable',
      angle: 45,
      status: 'send',
      quality: null,
      qualityEdited: true,
      difficulty: 24,
      difficultyEdited: true,
      comment: 'Changed',
      climbedAt: now,
      isBenchmark: true,
      attemptCount: 5,
    },
  });
  await updateTickLocal(db, 'owner', { uuid: 'old', input: { comment: 'Later edit' } });
  await runMigrations(db);
  const [root] = await peekPending(db);
  const token = `header.${btoa(JSON.stringify({ sub: 'owner' }))}.signature`;
  const tokenRead = vi.spyOn(authStore, 'getAuthToken').mockResolvedValue(token);
  onTestFinished(() => tokenRead.mockRestore());
  const fetch = vi.fn().mockRejectedValue({
    response: { status: 200, errors: [{ extensions: { code: 'TICK_BOARD_UNAVAILABLE' } }] },
  });
  await drainMutationQueue(db, { invalidateQueries: vi.fn() } as unknown as QueryClient, fetch);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][1].input).not.toHaveProperty('previousTick');
  expect(await db.getFirstAsync('SELECT * FROM boardsesh_ticks')).toEqual(original);
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: 4, difficulty: 22 });
  expect(await db.getFirstAsync("SELECT value FROM sync_meta WHERE key='checkpoint:boardsesh_ticks'")).toBeNull();
  expect(await getDeadLetters(db)).toMatchObject([{ id: root.id }, { last_error: 'BLOCKED_TICK_EDIT' }]);
  await updateTickLocal(db, 'owner', { uuid: 'old', input: { boardUuid: null, angle: 45, comment: 'Correction' } });
  expect(await getDeadLetters(db)).toHaveLength(0);
  expect(await db.getFirstAsync('SELECT angle, comment FROM boardsesh_ticks')).toEqual({
    angle: 45,
    comment: 'Correction',
  });
});

it('keeps a newer pull when a rejected edit gets retried and rewinds only the tick cursor', async () => {
  await seed();
  await updateTickLocal(db, 'owner', { uuid: 'old', input: { angle: 45, boardUuid: 'unavailable' } });
  const [root] = await peekPending(db);
  const reject = () =>
    db.runAsync("UPDATE pending_mutations SET status='dead_letter', last_error='TICK_BOARD_UNAVAILABLE' WHERE id=?", [
      root.id,
    ]);
  await reject();
  expect(await db.getFirstAsync('SELECT angle FROM boardsesh_ticks')).toEqual({ angle: 40 });
  await db.execAsync(`UPDATE boardsesh_ticks SET angle = 35;
    INSERT INTO sync_meta (key, value) VALUES ('checkpoint:boardsesh_ticks', 'ticks'),
      ('checkpoint:board_climb_ratings', 'ratings'), ('checkpoint:deletions', 'deletions')`);
  await retryDeadLetter(db, root.id);
  await reject();
  expect(await db.getFirstAsync('SELECT angle FROM boardsesh_ticks')).toEqual({ angle: 35 });
  expect(await db.getAllAsync("SELECT value FROM sync_meta WHERE key LIKE 'checkpoint:%' ORDER BY key")).toEqual([
    { value: 'ratings' },
    { value: 'deletions' },
  ]);
});

it.each(['TICK_BOARD_UNAVAILABLE', 'TICK_BOARD_INCOMPATIBLE'])(
  'corrects %s in place and preserves dependent votes',
  async (code) => {
    await seed();
    const edit = (input: Parameters<typeof updateTickLocal>[2]['input']) =>
      updateTickLocal(db, 'owner', { uuid: 'old', input });
    await edit({ boardUuid: 'wrong-wall', comment: 'First', quality: 5, qualityEdited: true, opinionAt: now });
    const childAt = '2026-11-02T00:01:00Z';
    await edit({ comment: 'Second', difficulty: 20, difficultyEdited: true, opinionAt: childAt });
    const [root] = await peekPending(db);
    const error = Object.assign(new Error('Invalid board'), {
      response: { status: 200, errors: [{ extensions: { code } }] },
    });
    const ownerToken = `header.${btoa(JSON.stringify({ sub: 'owner' }))}.signature`;
    const tokenRead = vi.spyOn(authStore, 'getAuthToken').mockResolvedValue(ownerToken);
    onTestFinished(() => tokenRead.mockRestore());
    const queryClient = { invalidateQueries: vi.fn() } as unknown as QueryClient;
    const fetch = vi.fn().mockRejectedValueOnce(error).mockResolvedValue({ getMyClimbOpinion: null });
    const drain = () => drainMutationQueue(db, queryClient, fetch);
    await drain();
    expect(fetch).toHaveBeenCalledOnce();
    expect(await getDeadLetters(db)).toMatchObject([
      { id: root.id, retry_count: 0 },
      { last_error: 'BLOCKED_TICK_EDIT' },
    ]);
    await runMigrations(db);
    await expect(edit({ qualityEdited: false, quality: 1 })).rejects.toThrow('Retry the rejected tick');
    expect(await peekPending(db)).toEqual([]);
    const correctionAt = '2026-11-02T00:02:00Z';
    await edit({ boardUuid: null, comment: 'Corrected', qualityEdited: false, quality: 1, opinionAt: correctionAt });
    const [revived] = await peekPending(db);
    expect(revived.id).toBe(root.id);
    expect(JSON.parse(revived.payload)).toMatchObject({
      boardUuid: null,
      quality: 5,
      qualityEdited: true,
      opinionAt: now,
    });
    await drain();
    // The mobile adapter also reads the current opinion after accepting each vote.
    const reads = fetch.mock.calls.filter(([document]) => document === GET_MY_CLIMB_OPINION);
    expect(reads.map(([, variables]) => variables)).toEqual([key, key]);
    const writes = fetch.mock.calls.filter(([document]) => document !== GET_MY_CLIMB_OPINION);
    expect(writes.every(([, variables]) => variables.uuid === 'old')).toBe(true);
    expect(writes.map(([, variables]) => variables.input)).toMatchObject([
      { boardUuid: 'wrong-wall' },
      { boardUuid: null, quality: 5, qualityEdited: true, opinionAt: now },
      { comment: 'Second', difficulty: 20, difficultyEdited: true, opinionAt: childAt },
      { comment: 'Corrected', boardUuid: null, opinionAt: correctionAt },
    ]);
    await retryDeadLetter(db, root.id);
    expect(await peekPending(db)).toEqual([]);
    expect(await getDeadLetters(db)).toEqual([]);
    expect(await db.getFirstAsync('SELECT comment FROM boardsesh_ticks')).toEqual({ comment: 'Corrected' });
  },
);

it('does not move rejected votes when correcting the status and angle', async () => {
  await seed();
  await updateTickLocal(db, 'owner', {
    uuid: 'old',
    input: { angle: 30, status: 'attempt', difficulty: 19, difficultyEdited: true },
  });
  await db.execAsync("UPDATE pending_mutations SET status='dead_letter', last_error='BAD_USER_INPUT'");
  await updateTickLocal(db, 'owner', { uuid: 'old', input: { angle: 40, status: 'send', difficultyEdited: false } });
  const [root] = await peekPending(db);
  expect(JSON.parse(root.payload)).toMatchObject({ angle: 40, status: 'send', difficultyEdited: false });
  expect(JSON.parse(root.payload)).not.toHaveProperty('vacatedAngle');
  expect(await readClimbOpinionLocal(db, 'owner', { ...key, angle: 30 })).toBeNull();
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ difficulty: 22 });
});

it('rebases parked note snapshots when undoing a rejected move to another angle', async () => {
  await seed();
  const edit = (input: UpdateTickVariables['input']) => updateTickLocal(db, 'owner', { uuid: 'old', input });
  await edit({ angle: 30, boardUuid: 'wrong', comment: 'Move' });
  await edit({ angle: 30, comment: 'Note' });
  await edit({ angle: 30, quality: 2, qualityEdited: true, comment: 'Second' });
  await db.execAsync(`UPDATE pending_mutations SET status='dead_letter', last_error='BAD_USER_INPUT'
    WHERE id=(SELECT MIN(id) FROM pending_mutations)`);
  await runMigrations(db);
  await edit({ boardUuid: null, comment: 'Fixed', qualityEdited: false, difficultyEdited: false });
  const queued = await db.getAllAsync<{ payload: string }>('SELECT payload FROM pending_mutations ORDER BY id');
  const payloads = queued.map(({ payload }) => JSON.parse(payload));
  expect(payloads.map((update) => update.comment)).toEqual(['Fixed', 'Note', 'Second', 'Fixed']);
  for (const update of payloads) {
    expect(update).toMatchObject({ uuid: 'old', previousAngle: 40, angle: 40 });
    expect(update.vacatedAngle).toBeUndefined();
    expect(update.qualityEdited).toBeFalsy();
  }
  expect(await readClimbOpinionLocal(db, 'owner', key)).toMatchObject({ quality: 4, difficulty: 22 });
  expect(await readClimbOpinionLocal(db, 'owner', { ...key, angle: 30 })).toBeNull();
});

it.each(['attempt', 'send', 'flash'])(
  'records the status before the offline %s edit for spray stats',
  async (status) => {
    await seed();
    await db.runAsync("UPDATE boardsesh_ticks SET board_type='spray', status=? WHERE uuid='old'", [status]);
    await updateTickLocal(db, 'owner', { uuid: 'old', input: { status: 'send', angle: 40, boardUuid: 'wrong' } });
    const [root] = await peekPending(db);
    expect(JSON.parse(root.payload)).toMatchObject({ previousStatus: status, previousAngle: 40 });
  },
);

it('does not visit the correction angle before a deliberate parked move', async () => {
  await seed();
  const target = { ...key, angle: 45 };
  await writeSyncedClimbOpinion(db, 'owner', {
    ...target,
    quality: 3,
    difficulty: 20,
    ratingUpdatedAt: now,
    difficultyUpdatedAt: now,
  });
  const edit = (input: UpdateTickVariables['input']) => updateTickLocal(db, 'owner', { uuid: 'old', input });
  await edit({ angle: 30, boardUuid: 'wrong' });
  await edit({ angle: 30, comment: 'Parked' });
  await edit({ angle: 35, quality: 2, qualityEdited: true, opinionAt: now });
  await db.execAsync(`UPDATE pending_mutations SET status='dead_letter', last_error='TICK_BOARD_INCOMPATIBLE'
    WHERE id=(SELECT MIN(id) FROM pending_mutations)`);
  await edit({ angle: 45, boardUuid: null, qualityEdited: false, difficultyEdited: false });
  const queued = await db.getAllAsync<{ payload: string }>('SELECT payload FROM pending_mutations ORDER BY id');
  const edits = queued.map(({ payload }) => JSON.parse(payload));
  expect(edits.map(({ previousAngle, angle }) => [previousAngle, angle])).toEqual([
    [40, 40],
    [40, 40],
    [40, 35],
    [35, 45],
  ]);
  expect(edits[2]).toMatchObject({ qualityEdited: true, quality: 2, opinionAt: now, vacatedAngle: 40 });
  expect(edits[3]).toMatchObject({ vacatedAngle: 35 });
  expect(await readClimbOpinionLocal(db, 'owner', target)).toMatchObject({ quality: 3, difficulty: 20 });
});
