import { streamKilterPowerSync, type KilterStream, type PowerSyncOp, type StreamLine } from '../api/powersync-client';
import { KilterApiError } from '../api/errors';

/**
 * The Kilter Grips reference catalog, pulled over PowerSync. Since December
 * 2026, layouts and walls require the accessible_layouts subscription in
 * addition to global and global_gyms. Public climbs come from REST (see
 * api/kilter-rest.ts). We coerce PowerSync's 0/1 ints to booleans here.
 *
 * The primary job for Flow A is enumerating `product_layouts` — that's the
 * list of `productLayoutUuid`s the catalog REST pull iterates. The other
 * tables drive a reconcile/verify pass (insert genuinely-new reference rows,
 * never clobber existing ones).
 */

export type KilterRefProduct = {
  /** Grips uses the product name as its id (e.g. "Kilter Board Original"). */
  id: string;
  productName: string;
  isListed: boolean;
};

export type KilterRefProductLayout = {
  /** Small integer-as-string, e.g. "27". Matches the climb's productLayoutUuid. */
  productLayoutUuid: string;
  productName: string;
  isListed: boolean;
  edgeLeft: number;
  edgeRight: number;
  edgeBottom: number;
  edgeTop: number;
};

export type KilterRefHold = {
  holdId: number;
  holdSetName: string | null;
};

export type KilterRefDifficultyGrade = {
  difficultyGradeId: number;
  boulderDifficulty: string | null;
  routeDifficulty: string | null;
  isListed: boolean;
};

export type KilterRefGym = {
  id: string;
  gymUuid: string;
  name: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  countryCode: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  instagramUsername: string | null;
  gymLogo: string | null;
  bannerLogo: string | null;
  isListed: boolean | null;
};

export type KilterRefWall = {
  id: string;
  wallUuid: string;
  gymUuid: string | null;
  name: string | null;
  productName: string | null;
  productLayoutUuid: string | null;
  isAdjustable: boolean | null;
  minAngle: number | null;
  maxAngle: number | null;
  angleIncrements: number | null;
  angle: number | null;
  serialNumber: string | null;
  accumulatedHoldSetValue: number | null;
  isListed: boolean | null;
  createdAt: string | null;
};

export type KilterReferencePull = {
  products: KilterRefProduct[];
  productLayouts: KilterRefProductLayout[];
  holds: KilterRefHold[];
  difficultyGrades: KilterRefDifficultyGrade[];
  gyms: KilterRefGym[];
  walls: KilterRefWall[];
  /** Only supplied for a completed snapshot with all reference subscriptions. */
  locationSnapshot?: { removedGymUuids: string[]; removedWallUuids: string[] };
};

const REFERENCE_STREAMS: KilterStream[] = ['global', 'global_gyms', 'accessible_layouts'];

// PowerSync raw-table columns are scalars (TEXT / INTEGER / REAL), never
// objects — coerce defensively without tripping no-base-to-string.
const num = (value: unknown): number => Number(value);
const nullableNum = (value: unknown): number | null => {
  if (value == null || value === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
};
const str = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
};
const nullableStr = (value: unknown): string | null => (value == null ? null : str(value));
const bool = (value: unknown): boolean => value === 1 || value === true || value === '1';
const nullableBool = (value: unknown): boolean | null => {
  if (value === 0 || value === false || value === '0') {
    return false;
  }
  return bool(value) ? true : null;
};

// REMOVE carries only object_id. A preceding PUT may have supplied a
// different natural key. Keep that association through repeated removals,
// and withdraw the tombstone if a later PUT restores the row.
function referenceRows<Row>() {
  const rows = new Map<string, Row>();
  const removed = new Set<string>();
  const keyByObjectId = new Map<string, string>();
  const latestObjectId = new Map<string, string>();
  return {
    rows,
    removed,
    put(objectId: string, key: string, row: Row) {
      keyByObjectId.set(objectId, key);
      latestObjectId.set(key, objectId);
      removed.delete(objectId);
      removed.delete(key);
      rows.set(key, row);
    },
    remove(objectId: string) {
      const key = keyByObjectId.get(objectId) ?? objectId;
      // An older object may be removed after its replacement was delivered.
      // Keep the replacement and disallow cleanup on this ambiguous snapshot.
      if (latestObjectId.has(key) && latestObjectId.get(key) !== objectId) {
        return false;
      }
      rows.delete(key);
      removed.add(key);
      return true;
    },
  };
}

// Each request starts with no cursor. Every nonempty bucket must therefore
// deliver data and finish pagination before the same checkpoint completes.
// Other catalogue reads can still use the rows if delivery is inconclusive.
function referenceCoverage() {
  const buckets = new Map<string, { needsRows: boolean; hasMore: boolean }>();
  let checkpointSeen = false;
  let checkpointId: string | undefined;
  let complete = false;
  let valid = true;
  function observe(line: StreamLine) {
    if ('checkpoint_diff' in line) {
      valid = false;
    } else if ('checkpoint' in line) {
      const { streams, buckets: metadata, last_op_id } = line.checkpoint ?? {};
      if (checkpointSeen || !Array.isArray(metadata) || !metadata.length || !Array.isArray(streams)) {
        valid = false;
      }
      checkpointSeen = true;
      checkpointId = last_op_id;
      if (Array.isArray(streams)) {
        if (
          streams.some(
            (stream) => stream?.errors !== undefined && (!Array.isArray(stream.errors) || stream.errors.length > 0),
          )
        ) {
          throw new KilterApiError('powersync', 'Kilter reference subscription failed');
        }
        if (!REFERENCE_STREAMS.every((name) => streams.some((stream) => stream?.name === name))) {
          valid = false;
        }
      }
      if (Array.isArray(metadata)) {
        for (const entry of metadata) {
          if (
            typeof entry?.bucket !== 'string' ||
            !entry.bucket ||
            buckets.has(entry.bucket) ||
            !Number.isSafeInteger(entry.count) ||
            entry.count < 0
          ) {
            valid = false;
            continue;
          }
          buckets.set(entry.bucket, { needsRows: entry.count > 0, hasMore: false });
        }
      }
    } else if ('data' in line) {
      const { bucket, has_more, data } = line.data;
      const delivery = buckets.get(bucket);
      if (!delivery || typeof has_more !== 'boolean') {
        valid = false;
        return;
      }
      if (data.length) {
        delivery.needsRows = false;
      }
      delivery.hasMore = has_more;
    } else if ('checkpoint_complete' in line) {
      const lastOpId = line.checkpoint_complete.last_op_id;
      complete = checkpointSeen && (lastOpId === undefined || lastOpId === checkpointId);
    }
  }
  return {
    observe,
    verified: () => valid && complete && [...buckets.values()].every((bucket) => !bucket.needsRows && !bucket.hasMore),
  };
}

export async function pullKilterReference(args: {
  accessToken: string;
  log?: (message: string) => void;
  /** Only the catalogue reader can enumerate layouts from stored aliases. */
  allowMissingLayouts?: boolean;
  /** Cancels the reference stream (a background job's shutdown or lost lease). */
  signal?: AbortSignal;
}): Promise<KilterReferencePull> {
  // A PowerSync stream can emit multiple PUT ops for the same row (initial
  // snapshot then updates, or the same row surfaced by both the `global` and
  // `global_gyms` buckets). Key each entity by its natural id so the latest op
  // wins and we never enumerate — or skip-log — the same wall/gym twice. Before
  // this, flat push() arrays let one duplicated `wall_uuid` inflate boardsSeen
  // and stack identical entries in the locations skip report.
  const products = new Map<string, KilterRefProduct>();
  const productLayouts = referenceRows<KilterRefProductLayout>();
  const holds = new Map<number, KilterRefHold>();
  const difficultyGrades = new Map<number, KilterRefDifficultyGrade>();
  const gyms = referenceRows<KilterRefGym>();
  const walls = referenceRows<KilterRefWall>();
  const coverage = referenceCoverage();
  let canReconcileLocations = true;

  await streamKilterPowerSync({
    accessToken: args.accessToken,
    signal: args.signal,
    streams: REFERENCE_STREAMS,
    requireCheckpointComplete: true,
    onReferenceLine: coverage.observe,
    onOp: (op: PowerSyncOp) => {
      if (op.op === 'REMOVE') {
        if (op.object_type === 'gyms') {
          if (!gyms.remove(op.object_id)) {
            canReconcileLocations = false;
          }
        } else if (op.object_type === 'walls') {
          if (!walls.remove(op.object_id)) {
            canReconcileLocations = false;
          }
        } else if (op.object_type === 'product_layouts') {
          if (!productLayouts.remove(op.object_id)) {
            canReconcileLocations = false;
          }
        }
        return;
      }
      if (!op.data) {
        canReconcileLocations = false;
        return;
      }
      const data = op.data;
      switch (op.object_type) {
        case 'products':
          products.set(str(data.id), {
            id: str(data.id),
            productName: str(data.product_name),
            isListed: bool(data.is_listed),
          });
          break;
        case 'product_layouts': {
          const productLayoutUuid = str(data.product_layout_uuid);
          const isListed = nullableBool(data.is_listed ?? data.isListed);
          if (!productLayoutUuid || isListed === null) {
            throw new KilterApiError('powersync', 'Invalid Kilter product layout identifier or listing flag');
          }
          productLayouts.put(op.object_id, productLayoutUuid, {
            productLayoutUuid,
            productName: str(data.product_name),
            isListed,
            edgeLeft: num(data.edge_left),
            edgeRight: num(data.edge_right),
            edgeBottom: num(data.edge_bottom),
            edgeTop: num(data.edge_top),
          });
          break;
        }
        case 'holds':
          holds.set(num(data.hold_id), { holdId: num(data.hold_id), holdSetName: nullableStr(data.hold_set_name) });
          break;
        case 'difficulty_grades':
          difficultyGrades.set(num(data.difficulty_grade_id), {
            difficultyGradeId: num(data.difficulty_grade_id),
            boulderDifficulty: nullableStr(data.boulder_difficulty),
            routeDifficulty: nullableStr(data.route_difficulty),
            isListed: bool(data.is_listed),
          });
          break;
        case 'gyms': {
          const id = str(data.id ?? op.object_id);
          const gymUuid = str(data.gym_uuid);
          const isListed = nullableBool(data.isListed ?? data.is_listed);
          if (!gymUuid || isListed === null) {
            canReconcileLocations = false;
          }
          gyms.put(op.object_id, gymUuid || id, {
            id,
            gymUuid,
            name: nullableStr(data.name),
            address: nullableStr(data.address),
            city: nullableStr(data.city),
            country: nullableStr(data.country),
            countryCode: nullableStr(data.countryCode ?? data.country_code),
            postalCode: nullableStr(data.postal_code),
            latitude: nullableNum(data.latitude),
            longitude: nullableNum(data.longitude),
            instagramUsername: nullableStr(data.instagramUsername ?? data.instagram_username),
            gymLogo: nullableStr(data.gymLogo ?? data.gym_logo),
            bannerLogo: nullableStr(data.bannerLogo ?? data.banner_logo),
            isListed,
          });
          break;
        }
        case 'walls': {
          const id = str(data.id ?? op.object_id);
          const wallUuid = str(data.wall_uuid);
          const isListed = nullableBool(data.isListed ?? data.is_listed);
          if (!wallUuid || isListed === null || (isListed && !str(data.gym_uuid))) {
            canReconcileLocations = false;
          }
          walls.put(op.object_id, wallUuid || id, {
            id,
            wallUuid,
            gymUuid: nullableStr(data.gym_uuid),
            name: nullableStr(data.name),
            productName: nullableStr(data.product_name),
            productLayoutUuid: nullableStr(data.product_layout_uuid),
            isAdjustable: nullableBool(data.is_adjustable),
            minAngle: nullableNum(data.min_angle),
            maxAngle: nullableNum(data.max_angle),
            angleIncrements: nullableNum(data.angle_increments),
            angle: nullableNum(data.angle),
            serialNumber: nullableStr(data.serial_number),
            accumulatedHoldSetValue: nullableNum(data.accumulated_hold_set_value),
            isListed,
            createdAt: nullableStr(data.created_at),
          });
          break;
        }
        default:
          // hold_sets / placement_types / videos / grade_systems stream too but
          // aren't needed for catalog ingest — ignore.
          break;
      }
    },
  });

  args.signal?.throwIfAborted();
  if (productLayouts.rows.size === 0 && !args.allowMissingLayouts) {
    throw new KilterApiError(
      'powersync',
      'Kilter reference pull returned no product_layouts — cannot enumerate the catalog',
    );
  }

  const result: KilterReferencePull = {
    products: [...products.values()],
    productLayouts: [...productLayouts.rows.values()],
    holds: [...holds.values()],
    difficultyGrades: [...difficultyGrades.values()],
    gyms: [...gyms.rows.values()],
    walls: [...walls.rows.values()],
  };
  if (
    coverage.verified() &&
    canReconcileLocations &&
    result.productLayouts.length &&
    result.gyms.length &&
    result.walls.length
  ) {
    result.locationSnapshot = {
      removedGymUuids: [...gyms.removed],
      removedWallUuids: [...walls.removed],
    };
  }
  args.log?.(
    `[kilter-catalog] reference pulled: ${result.products.length} products, ${result.productLayouts.length} layouts, ${result.holds.length} holds, ${result.difficultyGrades.length} grades, ${result.gyms.length} gyms, ${result.walls.length} walls`,
  );
  return result;
}
