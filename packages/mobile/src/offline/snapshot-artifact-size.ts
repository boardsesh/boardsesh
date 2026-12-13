import type { SnapshotGradesArtifact } from '@boardsesh/offline-sync';

type ArtifactSize = Pick<SnapshotGradesArtifact, 'bytes' | 'uncompressedBytes' | 'contentEncoding'>;

// Older gzip manifests omit decoded size. Keep the existing 6× wire estimate
// across the download and import, then recheck against the actual file.
const LEGACY_GZIP_MULTIPLIER = 6;
const SQLITE_RESERVE_BYTES = 32 * 1024 * 1024;

/**
 * A pending artifact occupies its decoded size while SQLite copies rows into
 * the database. Allow for the larger of the temporary wire file during transfer
 * and the estimated database growth during import. The two phases do not need
 * separate copies of the wire file. Already downloaded artifacts only need
 * room for import. Layout import and grades prefetch can overlap, so sum their
 * estimates and share one reserve for SQLite side files and block rounding.
 */
export function requiredArtifactFreeBytes(pending: readonly ArtifactSize[], importBytes = 0): number {
  let requiredBytes = importBytes + SQLITE_RESERVE_BYTES;
  for (const artifact of pending) {
    const decodedBytes = expectedDecodedBytesFor(artifact);
    requiredBytes +=
      decodedBytes === undefined
        ? artifact.bytes * LEGACY_GZIP_MULTIPLIER
        : decodedBytes + Math.max(decodedBytes, artifact.bytes);
  }
  return requiredBytes;
}

/**
 * The exact byte length a finished artifact must have, or undefined when the
 * manifest cannot say. An `identity` entry's `bytes` IS the decoded size (the
 * `board-snapshots/v1/` rollback prefix); a gzip entry needs
 * `uncompressedBytes`, which a pre-#4311 layout entry and a grades block
 * published in artifact shape 1 lack. A shape-2 grades block carries it
 * (docs/data/board-snapshots.md, "Artifact shape"), so a grades file is then held to
 * its exact size like a layout file.
 */
export function expectedDecodedBytesFor(entry: ArtifactSize): number | undefined {
  if (typeof entry.uncompressedBytes === 'number' && entry.uncompressedBytes > 0) {
    return entry.uncompressedBytes;
  }
  return entry.contentEncoding === 'identity' ? entry.bytes : undefined;
}
