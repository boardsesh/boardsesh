import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from './snapshot-source-file-system';
import { Paths } from 'expo-file-system';
import {
  ARTIFACT_SCHEMA_VERSION,
  type SnapshotGradesArtifact,
  type SnapshotManifestEntry,
} from '@boardsesh/offline-sync';
import { prepareSnapshotStorage, releaseArtifact } from '../snapshot-storage';
import { isSnapshotInUse } from '../snapshot-paths';

const RESERVE = 32 * 1024 * 1024;
const stats = { watermarkUpdatedAt: '2026-05-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 100 };
const layout: SnapshotManifestEntry = {
  boardType: 'kilter',
  layoutId: 8,
  key: 'kilter/8/2026-06-01.db',
  url: 'https://example.test/kilter-8.db',
  bytes: 1_000_000,
  contentEncoding: 'gzip',
  builtAt: '2026-06-01T00:00:00.000Z',
  schemaVersion: ARTIFACT_SCHEMA_VERSION,
  tables: { board_climbs: stats, board_climb_stats: stats },
};

const grades: SnapshotGradesArtifact = {
  key: 'grades/8.db',
  url: 'https://example.test/grades.db',
  bytes: 2_000_000,
  contentEncoding: 'gzip',
  builtAt: layout.builtAt,
  schemaVersion: ARTIFACT_SCHEMA_VERSION,
  tables: { board_climb_grades: stats },
};

const exactLayout = { ...layout, uncompressedBytes: 4_000_000 };
const exactGrades = { ...grades, uncompressedBytes: 5_000_000 };

function prepare(entry: SnapshotManifestEntry, gradesInUse: readonly string[] = []) {
  return prepareSnapshotStorage({ kind: 'layout', entry }, 'test', gradesInUse);
}

function storeFile(uri: string, size: number) {
  state.files.set(uri, { text: null, bytes: new Uint8Array(), size, lastModified: 1 });
}

beforeEach(async () => {
  for (const uri of state.files.keys()) {
    await releaseArtifact(uri, { imported: false });
  }
  state.files.clear();
  state.deletedUris = [];
  state.availableDiskSpace = 10_000_000_000;
});

describe('combined layout and grades space before transfer', () => {
  describe.each([
    {
      label: 'both decoded sizes share one reserve',
      entry: { ...exactLayout, grades: exactGrades },
      required: 2 * 4_000_000 + 2 * 5_000_000,
    },
    {
      label: 'legacy gzip artifacts keep both conservative estimates',
      entry: { ...layout, grades },
      required: layout.bytes * 6 + grades.bytes * 6,
    },
    {
      label: 'identity artifacts already carry the decoded size',
      entry: {
        ...layout,
        contentEncoding: 'identity' as const,
        grades: { ...grades, contentEncoding: 'identity' as const },
      },
      required: layout.bytes * 2 + grades.bytes * 2,
    },
    {
      label: 'legacy grades beside an exact layout',
      entry: { ...exactLayout, grades },
      required: 2 * 4_000_000 + grades.bytes * 6,
    },
    {
      label: 'legacy layout beside exact grades',
      entry: { ...layout, grades: exactGrades },
      required: layout.bytes * 6 + 2 * 5_000_000,
    },
    {
      label: 'wire file larger than the decoded copy',
      entry: { ...layout, uncompressedBytes: 900_000 },
      required: layout.bytes + 900_000,
    },
    {
      label: 'grades too old for the engine to prefetch',
      entry: { ...exactLayout, grades: { ...exactGrades, schemaVersion: ARTIFACT_SCHEMA_VERSION - 1 } },
      required: 2 * 4_000_000,
    },
  ])('$label', ({ entry, required }) => {
    it.each([-1, 0, 1])('checks the combined requirement at offset %i bytes', (offset) => {
      state.availableDiskSpace = required + RESERVE + offset;
      if (offset < 0) {
        expect(() => prepare(entry)).toThrow(/insufficient disk space/);
      } else {
        expect(prepare(entry).reused).toBe(false);
      }
    });
  });

  it('refuses an unreadable free-space sample', () => {
    state.availableDiskSpace = Number.NaN;
    expect(() => prepare(layout)).toThrow(/insufficient disk space/);
  });

  it('reserves only import space for complete grades in use, keeping the full estimate for a partial', () => {
    // The key grades/8.db looks like a layout after sanitising. Use the
    // downloader's disambiguated path for both the partial and completed file.
    const uri = prepareSnapshotStorage({ kind: 'grades', entry: exactGrades }, 'test').destination.uri;
    const entry = { ...exactLayout, grades: exactGrades };
    state.availableDiskSpace = 2 * 4_000_000 + 5_000_000 + RESERVE;
    storeFile(uri, 4_999_999);
    expect(() => prepare(entry, [grades.key])).toThrow(/insufficient disk space/);
    storeFile(uri, 5_000_000);
    expect(prepare(entry, [grades.key]).reused).toBe(false);
    state.availableDiskSpace -= 1;
    expect(() => prepare(entry, [grades.key])).toThrow(/insufficient disk space/);
    expect(state.deletedUris).toEqual([]);
  });
});

function finish(entry: SnapshotManifestEntry, size = 4_000_000) {
  const storage = prepare(entry);
  if (storage.reused) {
    throw new Error('Expected a fresh download');
  }
  storeFile(storage.destination.uri, size);
  storage.finishDownload(storage.destination, size);
  return storage.destination.uri;
}

describe('active layout files', () => {
  const largeLayout = { ...layout, bytes: 103_000_000, uncompressedBytes: 271_000_000 };

  it('frees only the oldest inactive file needed to start a fresh layout', async () => {
    const active = finish({ ...layout, layoutId: 9 });
    const oldest = finish({ ...layout, layoutId: 10 }, 120_000_000);
    const newer = finish({ ...layout, layoutId: 11 }, 90_000_000);
    await releaseArtifact(oldest, { imported: false });
    await releaseArtifact(newer, { imported: false });
    const newerFile = state.files.get(newer);
    if (newerFile) {
      newerFile.lastModified = 2;
    }
    state.availableDiskSpace = 500_000_000;

    expect(prepare(largeLayout).reused).toBe(false);
    expect(state.deletedUris).toEqual([`${oldest}.complete`, oldest]);
    expect(state.files.has(active)).toBe(true);
    expect(state.files.has(newer)).toBe(true);
  });

  it('stops evicting if the first deletion frees less space than expected', async () => {
    const oldest = finish({ ...layout, layoutId: 10 }, 120_000_000);
    const smaller = finish({ ...layout, layoutId: 11 }, 60_000_000);
    await releaseArtifact(oldest, { imported: false });
    await releaseArtifact(smaller, { imported: false });
    // Another writer takes the freed space. The remaining 60 MB cannot cover the deficit.
    const disk = vi.spyOn(Paths, 'availableDiskSpace', 'get').mockReturnValue(500_000_000);
    try {
      expect(() => prepare(largeLayout)).toThrow(/insufficient disk space/);
      expect(state.deletedUris).toEqual([`${oldest}.complete`, oldest]);
      expect(state.files.has(smaller)).toBe(true);
    } finally {
      disk.mockRestore();
    }
  });

  it.each(['retained', 'just downloaded'])('keeps a smaller layout if a %s import cannot fit', async (mode) => {
    const small = { ...layout, layoutId: 9, uncompressedBytes: 60_000_000 };
    const other = finish(small, small.uncompressedBytes);
    await releaseArtifact(other, { imported: false });
    const storage = prepare(largeLayout);
    if (storage.reused) {
      throw new Error('Expected a fresh download');
    }
    const { destination } = storage;
    storeFile(destination.uri, largeLayout.uncompressedBytes);
    const complete = () => storage.finishDownload(destination, largeLayout.uncompressedBytes);
    if (mode === 'retained') {
      complete();
      await releaseArtifact(destination.uri, { imported: false });
    }
    state.availableDiskSpace = 100_000_000;
    expect(mode === 'retained' ? () => prepare(largeLayout) : complete).toThrow(/insufficient disk space/);
    expect(state.deletedUris).toEqual([]);
    expect(prepare(small).reused).toBe(true);
    expect(isSnapshotInUse(other)).toBe(true);
    expect(isSnapshotInUse(`${other}.complete`)).toBe(true);
    expect(isSnapshotInUse(destination.uri)).toBe(false);
  });

  it.each(['fresh', 'retained'])('reclaims only inactive files to make room for a %s import', async (mode) => {
    const entry = { ...layout, bytes: 103_000_000, uncompressedBytes: 271_000_000 };
    const active = finish({ ...layout, layoutId: 9 });
    const inactive = finish({ ...layout, layoutId: 10 }, 120_000_000);
    await releaseArtifact(inactive, { imported: false });
    const storage = prepare(entry);
    if (storage.reused) {
      throw new Error('Expected a fresh download');
    }
    const { destination } = storage;
    storeFile(destination.uri, entry.uncompressedBytes);
    if (mode === 'retained') {
      storage.finishDownload(destination, entry.uncompressedBytes);
      await releaseArtifact(destination.uri, { imported: false });
    }

    // The import needs ~305 MB. Only evicting the inactive layout makes it fit.
    state.availableDiskSpace = 250_000_000;
    if (mode === 'retained') {
      expect(prepare(entry).reused).toBe(true);
    } else {
      storage.finishDownload(destination, entry.uncompressedBytes);
    }

    expect(state.deletedUris).toEqual([`${inactive}.complete`, inactive]);
    expect(state.files.has(active)).toBe(true);
    expect(state.files.get(`${destination.uri}.complete`)?.text).toBe(entry.builtAt);
  });

  it('leaves other retained files alone when a reused layout already has room to import', async () => {
    const other = finish({ ...layout, layoutId: 9 });
    await releaseArtifact(other, { imported: false });
    const first = finish(layout);
    await releaseArtifact(first, { imported: false });
    state.availableDiskSpace = 100_000_000;
    expect(prepare(layout).reused).toBe(true);
    expect(state.deletedUris).toEqual([]);
  });

  it.each([
    { label: 'low free space', free: 900_000_000, size: 4_000_000 },
    { label: 'retention budget', free: 10_000_000_000, size: 400 * 1024 * 1024 },
  ])('keeps the first layout available to another size under $label', async ({ free, size }) => {
    const first = finish(layout, size);
    state.availableDiskSpace = free;
    finish({ ...layout, layoutId: 9 });
    expect(state.files.has(first)).toBe(true);
    expect(state.files.has(`${first}.complete`)).toBe(true);

    await releaseArtifact(first, { imported: false });
    finish({ ...layout, layoutId: 10 });
    expect(state.files.has(first)).toBe(false);
  });

  it('reconciles the retained byte budget when interrupted layouts return to the cache', async () => {
    const first = finish(layout, 300 * 1024 * 1024);
    const second = finish({ ...layout, layoutId: 9 }, 300 * 1024 * 1024);
    await releaseArtifact(first, { imported: false });
    expect(state.files.has(first)).toBe(true);
    await releaseArtifact(second, { imported: false });
    expect(state.files.has(first)).toBe(false);
    expect(state.files.has(second)).toBe(true);
  });

  it('leaves newer layouts and unrecognized files alone when the manifest is stale', async () => {
    const newer = finish({ ...layout, builtAt: '2026-06-01T00:00:00.000002Z' });
    await releaseArtifact(newer, { imported: false });
    const unrelated = 'file://cache-root/board-snapshots/kilter-8-other.db';
    storeFile(unrelated, 50_000);
    state.availableDiskSpace = 900_000_000;
    finish(layout);
    expect(state.files.has(newer)).toBe(true);
    expect(state.files.has(unrelated)).toBe(true);
    expect(state.deletedUris).toEqual([]);
  });

  it('protects a reused layout through the superseded-build sweep until release', async () => {
    const first = finish(layout);
    await releaseArtifact(first, { imported: false });
    expect(prepare(layout).reused).toBe(true);
    finish({ ...layout, builtAt: '2026-06-02T00:00:00.000Z' });
    expect(state.files.has(first)).toBe(true);
    await releaseArtifact(first, { imported: true });
    expect(state.files.has(first)).toBe(false);
  });
});
