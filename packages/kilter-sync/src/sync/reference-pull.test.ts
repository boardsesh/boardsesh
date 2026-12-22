import { beforeEach, describe, expect, it, vi } from 'vitest';

// Capture the ops the mocked PowerSync stream should replay. vi.hoisted so the
// vi.mock factory (hoisted above imports) can close over it safely.
const hoisted = vi.hoisted(() => ({
  ops: [] as Array<Record<string, unknown>>,
  signals: [] as unknown[],
  checkpoints: [] as unknown[],
  batches: [] as unknown[],
  completion: {} as Record<string, unknown>,
  request: vi.fn(),
}));

vi.mock('../api/powersync-client', () => ({
  streamKilterPowerSync: async (args: {
    onOp: (op: Record<string, unknown>) => void | Promise<void>;
    onReferenceLine: (line: unknown) => void;
    signal?: AbortSignal;
  }) => {
    hoisted.request(args);
    hoisted.signals.push(args.signal);
    for (const checkpoint of hoisted.checkpoints) {
      args.onReferenceLine({ checkpoint });
    }
    for (const batch of hoisted.batches) {
      args.onReferenceLine(batch);
    }
    for (const op of hoisted.ops) {
      await args.onOp(op);
    }
    args.onReferenceLine({ checkpoint_complete: hoisted.completion });
  },
}));

import { pullKilterReference } from './reference-pull';

function put(objectType: string, objectId: string, data: Record<string, unknown>): Record<string, unknown> {
  return { op_id: objectId, op: 'PUT', object_type: objectType, object_id: objectId, data };
}

const layoutOp = put('product_layouts', '27', {
  product_layout_uuid: '27',
  product_name: 'Kilter Board Original',
  is_listed: 1,
  edge_left: 0,
  edge_right: 144,
  edge_bottom: 12,
  edge_top: 156,
});

const gymOp = put('gyms', 'row-gym', { gym_uuid: 'a', isListed: 1 });
const wallOp = put('walls', 'row-wall', { wall_uuid: 'b', gym_uuid: 'a', is_listed: 1 });
const completeCheckpoint = {
  last_op_id: '100',
  buckets: [
    { bucket: 'reference', count: 3 },
    { bucket: 'empty', count: 0 },
  ],
  streams: [{ name: 'global', errors: [] }, { name: 'global_gyms' }, { name: 'accessible_layouts', errors: [] }],
};
const fullBatch = { data: { bucket: 'reference', data: [layoutOp, gymOp, wallOp], has_more: false } };
function remove(objectType: string, objectId: string) {
  return { op_id: objectId, op: 'REMOVE', object_type: objectType, object_id: objectId };
}

describe('pullKilterReference', () => {
  beforeEach(() => {
    hoisted.ops = [layoutOp, gymOp, wallOp];
    hoisted.checkpoints = [completeCheckpoint];
    hoisted.batches = [fullBatch];
    hoisted.completion = { last_op_id: '100' };
    hoisted.request.mockClear();
  });

  it('subscribes to the three reference streams and requires a completed checkpoint', async () => {
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(hoisted.request).toHaveBeenCalledWith(
      expect.objectContaining({
        streams: ['global', 'global_gyms', 'accessible_layouts'],
        requireCheckpointComplete: true,
      }),
    );
    expect(reference.locationSnapshot).toEqual({ removedGymUuids: [], removedWallUuids: [] });
  });

  it.each([
    { checkpoints: [] },
    { checkpoints: [{}] },
    { checkpoints: [{ ...completeCheckpoint, streams: completeCheckpoint.streams.slice(0, 2) }] },
    { checkpoints: [completeCheckpoint, completeCheckpoint] },
    { checkpoints: [{ ...completeCheckpoint, buckets: [] }] },
    { checkpoints: [{ ...completeCheckpoint, buckets: [{ bucket: 'reference', count: '3' }] }] },
    {
      checkpoints: [
        { ...completeCheckpoint, buckets: [...completeCheckpoint.buckets, { bucket: 'missing', count: 1 }] },
      ],
    },
  ])('withholds cleanup on ambiguous checkpoint metadata ($checkpoints)', async ({ checkpoints }) => {
    hoisted.checkpoints = checkpoints;
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.locationSnapshot).toBeUndefined();
    expect(reference.productLayouts).toHaveLength(1);
  });

  it.each([
    { batches: [{ data: { ...fullBatch.data, has_more: true } }] },
    { batches: [{ data: { ...fullBatch.data, data: [] } }] },
    { batches: [fullBatch, { checkpoint_diff: {} }] },
    { batches: [fullBatch, { data: { ...fullBatch.data, bucket: 'unexpected' } }] },
  ])('withholds cleanup for incomplete bucket delivery ($batches)', async ({ batches }) => {
    hoisted.batches = batches;
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.locationSnapshot).toBeUndefined();
    expect(reference.walls).toHaveLength(1);
  });

  it('requires matching checkpoint IDs when provided', async () => {
    hoisted.completion = { last_op_id: '101' };
    expect((await pullKilterReference({ accessToken: 'token' })).locationSnapshot).toBeUndefined();
  });

  it('accepts a nonempty bucket after its last page arrives', async () => {
    hoisted.batches = [{ data: { ...fullBatch.data, has_more: true } }, { data: { ...fullBatch.data, data: [] } }];
    expect((await pullKilterReference({ accessToken: 'token' })).locationSnapshot).toBeDefined();
  });

  it.each([undefined, 'unknown', 2])('rejects an invalid product layout listing flag %s', async (isListed) => {
    hoisted.ops = [put('product_layouts', '27', { product_layout_uuid: '27', is_listed: isListed })];
    await expect(pullKilterReference({ accessToken: 'token', allowMissingLayouts: true })).rejects.toMatchObject({
      code: 'powersync',
    });
  });

  it('keeps a replacement after a stale removal for the previous object ID', async () => {
    hoisted.ops.push({ ...wallOp, object_id: 'new-b' }, remove('walls', 'row-wall'));
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.walls.map((wall) => wall.id)).toEqual(['new-b']);
    expect(reference.locationSnapshot).toBeUndefined();
  });

  it('rejects subscription errors without copying upstream details into the error', async () => {
    hoisted.checkpoints = [
      { streams: [...completeCheckpoint.streams.slice(0, 2), { name: 'accessible_layouts', errors: ['private'] }] },
    ];
    await expect(pullKilterReference({ accessToken: 'token' })).rejects.toMatchObject({
      code: 'powersync',
      message: 'Kilter reference subscription failed',
    });
  });

  it('tracks final removals by natural UUID, including a REMOVE without a preceding PUT', async () => {
    hoisted.ops.push(
      put('gyms', 'row-c', { gym_uuid: 'c', is_listed: 1 }),
      put('walls', 'row-d', { wall_uuid: 'd', gym_uuid: 'c', is_listed: 1 }),
      remove('gyms', 'row-c'),
      remove('walls', 'row-d'),
      remove('walls', 'row-d'),
      remove('gyms', 'other-gym'),
      remove('walls', 'other-wall'),
    );
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.gyms.map((gym) => gym.gymUuid)).toEqual(['a']);
    expect(reference.walls.map((wall) => wall.wallUuid)).toEqual(['b']);
    expect(reference.locationSnapshot).toEqual({
      removedGymUuids: ['c', 'other-gym'],
      removedWallUuids: ['d', 'other-wall'],
    });
  });

  it('cancels removals when the same rows reappear, even with different object IDs', async () => {
    hoisted.ops.push(remove('gyms', 'row-gym'), remove('walls', 'row-wall'), gymOp, { ...wallOp, object_id: 'new-b' });
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.gyms).toHaveLength(1);
    expect(reference.walls).toHaveLength(1);
    expect(reference.locationSnapshot).toEqual({ removedGymUuids: [], removedWallUuids: [] });
  });

  it('does not treat malformed flags as unlisted', async () => {
    hoisted.ops.push(
      put('gyms', 'row-gym', { gym_uuid: 'a', is_listed: 'unknown' }),
      put('walls', 'row-wall', { wall_uuid: 'b', gym_uuid: 'a', is_listed: 2 }),
    );
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.gyms[0].isListed).toBeNull();
    expect(reference.walls[0].isListed).toBeNull();
    expect(reference.locationSnapshot).toBeUndefined();
  });

  it('allows unlisted walls without an associated gym', async () => {
    hoisted.ops.push(put('walls', 'unlisted', { wall_uuid: 'c', is_listed: 0 }));
    const reference = await pullKilterReference({ accessToken: 'token' });
    expect(reference.walls[1].isListed).toBe(false);
    expect(reference.locationSnapshot).toBeDefined();
  });

  it.each([
    { ops: [layoutOp, gymOp] },
    { ops: [layoutOp, wallOp] },
    { ops: [layoutOp, gymOp, wallOp, remove('product_layouts', '27')] },
    { ops: [layoutOp, gymOp, wallOp, put('walls', 'no-id', { gym_uuid: 'a', is_listed: 1 })] },
  ])('does not authorize cleanup from incomplete reference tables ($ops)', async ({ ops }) => {
    hoisted.ops = ops;
    const reference = await pullKilterReference({ accessToken: 'token', allowMissingLayouts: true });
    expect(reference.locationSnapshot).toBeUndefined();
  });

  it('dedups repeated PUTs for the same wall/gym, last write wins', async () => {
    hoisted.ops = [
      layoutOp,
      // Same wall_uuid streamed twice (snapshot + update) — later op wins.
      put('walls', 'row-1', { wall_uuid: 'wall-a', product_name: 'Kilter Board Original', angle: 30, is_listed: 1 }),
      put('walls', 'row-1', { wall_uuid: 'wall-a', product_name: 'Kilter Board Original', angle: 40, is_listed: 1 }),
      // A distinct wall stays.
      put('walls', 'row-2', { wall_uuid: 'wall-b', product_name: 'Kilter Board Original', angle: 25, is_listed: 1 }),
      // Same gym_uuid twice — later name wins.
      put('gyms', 'g-1', { gym_uuid: 'gym-a', name: 'First Name' }),
      put('gyms', 'g-1', { gym_uuid: 'gym-a', name: 'Second Name' }),
    ];

    const reference = await pullKilterReference({ accessToken: 'token' });

    expect(reference.walls).toHaveLength(2);
    const wallA = reference.walls.find((wall) => wall.wallUuid === 'wall-a');
    expect(wallA?.angle).toBe(40);

    expect(reference.gyms).toHaveLength(1);
    expect(reference.gyms[0].name).toBe('Second Name');

    expect(reference.productLayouts).toHaveLength(1);
  });

  it('dedups product_layouts / holds / grades by their natural key', async () => {
    hoisted.ops = [
      layoutOp,
      // Duplicate product_layout row — collapses to one.
      { ...layoutOp, op_id: '27b' },
      put('holds', 'h-1', { hold_id: 100, hold_set_name: 'A' }),
      put('holds', 'h-1', { hold_id: 100, hold_set_name: 'A-renamed' }),
      put('difficulty_grades', 'd-1', { difficulty_grade_id: 10, boulder_difficulty: 'V4', is_listed: 1 }),
      put('difficulty_grades', 'd-1', { difficulty_grade_id: 10, boulder_difficulty: 'V5', is_listed: 1 }),
    ];

    const reference = await pullKilterReference({ accessToken: 'token' });

    expect(reference.productLayouts).toHaveLength(1);
    expect(reference.holds).toHaveLength(1);
    expect(reference.holds[0].holdSetName).toBe('A-renamed');
    expect(reference.difficultyGrades).toHaveLength(1);
    expect(reference.difficultyGrades[0].boulderDifficulty).toBe('V5');
  });

  it('throws when no product_layouts stream (cannot enumerate the catalog)', async () => {
    hoisted.ops = [put('walls', 'row-1', { wall_uuid: 'wall-a', is_listed: 1 })];
    await expect(pullKilterReference({ accessToken: 'token' })).rejects.toThrow(/no product_layouts/);
  });

  it("hands the caller's signal to the reference stream, so a stopped job does not wait out its timeout", async () => {
    hoisted.ops = [layoutOp];
    hoisted.signals = [];
    const controller = new AbortController();

    await pullKilterReference({ accessToken: 'token', signal: controller.signal });

    expect(hoisted.signals).toEqual([controller.signal]);
  });
});
