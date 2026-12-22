import { afterEach, describe, expect, it, vi } from 'vitest';
import { pullKilterReference } from './reference-pull';

const layout = {
  op: 'PUT',
  object_type: 'product_layouts',
  object_id: '7',
  data: { product_layout_uuid: '7', product_name: 'Kilter Board Original', is_listed: 1 },
};
const gym = { op: 'PUT', object_type: 'gyms', object_id: 'gym', data: { gym_uuid: 'gym', is_listed: 1 } };
const wall = {
  op: 'PUT',
  object_type: 'walls',
  object_id: 'wall',
  subkey: 'a',
  data: { wall_uuid: 'wall', gym_uuid: 'gym', is_listed: 1, angle: 40 },
};
const other = { ...wall, object_id: 'other', data: { ...wall.data, wall_uuid: 'other' } };
const remove = { op: 'REMOVE', object_type: 'walls', object_id: 'wall', subkey: 'a' };
const clear = { op: 'CLEAR', op_id: '1', checksum: 123 };

function batch(bucket: string, ops: unknown[], hasMore = false) {
  return { data: { bucket, data: ops, has_more: hasMore } };
}

async function read(...batches: ReturnType<typeof batch>[]) {
  const checkpoint = {
    streams: ['global', 'global_gyms', 'accessible_layouts'].map((name) => ({ name, errors: [] })),
    buckets: [...new Set(batches.map((line) => line.data.bucket))].map((bucket) => ({ bucket, count: 1 })),
  };
  const snapshot = [{ checkpoint }, ...batches, { checkpoint_complete: {} }]
    .map((line) => JSON.stringify(line))
    .join('\n');
  vi.stubGlobal('fetch', async () => new Response(snapshot));
  return pullKilterReference({ accessToken: 'test' });
}

afterEach(() => vi.unstubAllGlobals());

describe('PowerSync reference memberships', () => {
  it('resets only the compacted bucket and accepts a leading CLEAR', async () => {
    const ref = await read(
      batch('first', [clear, layout, gym, wall]),
      batch('second', [other], true),
      batch('second', [clear, { ...other, object_id: 'new', data: { ...other.data, wall_uuid: 'new' } }]),
    );
    expect(ref.walls.map((row) => row.wallUuid)).toEqual(['wall', 'new']);
    expect(ref.locationSnapshot?.removedWallUuids).toEqual([]);
  });

  it('keeps the remaining bucket copy when the other bucket removes the wall', async () => {
    const ref = await read(
      batch('first', [layout, gym, wall], true),
      batch('second', [wall]),
      batch('first', [remove]),
    );
    expect(ref.walls.map((row) => row.wallUuid)).toEqual(['wall']);
    expect(ref.locationSnapshot?.removedWallUuids).toEqual([]);
  });

  it('retains a wall when another object ID for its natural UUID is withdrawn', async () => {
    const ref = await read(
      batch('first', [layout, gym, wall, other]),
      batch('second', [
        { ...wall, object_id: 'duplicate' },
        { ...remove, object_id: 'duplicate' },
      ]),
    );
    expect(ref.walls.map((row) => row.wallUuid)).toEqual(['wall', 'other']);
    expect(ref.locationSnapshot?.removedWallUuids).toEqual([]);
  });

  it('uses the surviving subkey’s fields, including when an older membership wins', async () => {
    const stillListed = { ...wall, subkey: 'b' };
    const newer = { ...wall, data: { ...wall.data, angle: 20, is_listed: 0 } };
    const ref = await read(batch('first', [layout, gym, stillListed, newer, remove]));
    expect(ref.walls).toMatchObject([{ angle: 40, isListed: true }]);
    expect(ref.locationSnapshot?.removedWallUuids).toEqual([]);
  });

  it('withdraws a wall only after its final membership goes away', async () => {
    const ref = await read(batch('first', [layout, gym, wall, other, remove]), batch('second', [wall, remove]));
    expect(ref.walls.map((row) => row.wallUuid)).toEqual(['other']);
    expect(ref.locationSnapshot?.removedWallUuids).toEqual(['wall']);
  });
});
