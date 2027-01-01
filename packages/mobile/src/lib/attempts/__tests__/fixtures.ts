import { Catalog } from '../catalog';
import type { AttemptProject, Clip } from '../types';

// jsdom runs in Node but Vite can't bundle a static import of node:sqlite for it.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const { randomUUID } = process.getBuiltinModule('node:crypto');

export const project: AttemptProject = {
  boardName: 'kilter',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: 'session',
};
export function fixture(overrides: Partial<Clip> = {}): Clip {
  return {
    ...project,
    id: randomUUID(),
    outcome: 'try',
    recordedAt: 1_600_000_000_000,
    attemptNumber: 1,
    durationMs: 30000,
    startMs: 0,
    endMs: 30000,
    coverMs: 0,
    bytes: 15000000,
    width: 720,
    height: 1280,
    postId: null,
    ...overrides,
  };
}

export async function testCatalog() {
  const db = new DatabaseSync(':memory:');
  const catalog = new Catalog({
    execAsync: async (sql) => db.exec(sql),
    runAsync: async (sql, binds) => db.prepare(sql).run(...binds),
    getFirstSync: <Result>(sql: string, binds: (string | number | null)[]) =>
      (db.prepare(sql).get(...binds) as Result) ?? null,
    getFirstAsync: async <Result>(sql: string, binds: (string | number | null)[]) =>
      (db.prepare(sql).get(...binds) as Result) ?? null,
    getAllAsync: async <Result>(sql: string, binds: (string | number | null)[]) =>
      db.prepare(sql).all(...binds) as Result[],
  });
  await catalog.initialize('owner');
  return { db, catalog };
}
