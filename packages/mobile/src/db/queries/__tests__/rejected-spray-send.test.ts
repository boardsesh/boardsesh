import { expect, it } from 'vite-plus/test';
import { createTestDatabase } from '@boardsesh/offline-sync/testing';
import { enqueue, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { readRejectedSpraySend } from '../rejected-spray-send';

it.each(['create', 'update'] as const)(
  'offers only the owner the rejected %s and removes it after correction',
  async (operation) => {
    const db = createTestDatabase();
    try {
      await runMigrations(db);
      await stampLocalUserId(db, 'owner');
      await db.runAsync(`INSERT INTO boardsesh_ticks(uuid,board_type,climb_uuid,angle,climbed_at,status,comment,quality)
      VALUES ('original','spray','project',40,'2026-02-01','send','kept',5)`);
      await enqueue(
        db,
        'boardsesh_ticks',
        operation,
        { uuid: 'original' },
        operation === 'create' ? 'original' : 'edit-id',
        operation === 'update' ? { entityKey: 'original' } : {},
      );
      await db.runAsync("UPDATE pending_mutations SET status='dead_letter',last_error='unrelated'");
      expect(await readRejectedSpraySend(db, 'owner')).toBeNull();
      await db.runAsync("UPDATE pending_mutations SET last_error='SPRAY_CLIMB_GRADE_REQUIRED'");
      expect(await readRejectedSpraySend(db, 'other')).toBeNull();
      expect(await readRejectedSpraySend(db, 'owner')).toMatchObject({
        uuid: 'original',
        gradeRequired: true,
        angle: 40,
        quality: 5,
        comment: 'kept',
        climbUuid: 'project',
        climbName: '',
      });
      await db.runAsync("UPDATE pending_mutations SET status='pending'");
      expect(await readRejectedSpraySend(db, 'owner')).toBeNull();
    } finally {
      db.close();
    }
  },
);
