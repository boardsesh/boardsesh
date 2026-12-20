import type { SnapshotGradesArtifact } from '@boardsesh/offline-sync';

type ArtifactSize = Pick<SnapshotGradesArtifact, 'bytes' | 'uncompressedBytes' | 'contentEncoding'>;

// Identity artifacts are already stored as SQLite files, so they only need room
// for the download plus write overhead. Gzip artifacts may temporarily require
// the compressed object and the decompressed SQLite file; board_climbs +
// board_climb_stats are text-heavy, so keep that path deliberately conservative.
//
// These are GUESSES, and the gzip one is expensive: 6× a 103 MB artifact demands
// ~618 MB free to download a file that needs ~374 MB, so a storage-tight phone
// is refused a download it could have completed. They are now only the fallback
// for manifest entries built before `uncompressedBytes` shipped (issue #4311) —
// with that field the requirement is computed exactly in `requiredArtifactFreeBytes`.
const IDENTITY_FREE_SPACE_SAFETY_MULTIPLIER = 2;
const GZIP_FREE_SPACE_SAFETY_MULTIPLIER = 6;

// Headroom over the exact figure: SQLite journal/WAL side files during the
// import, plus filesystem block rounding.
const EXACT_FREE_SPACE_SLACK_BYTES = 32 * 1024 * 1024;

/**
 * Budget wire + decoded bytes for each pending download, or a conservative
 * multiplier on older manifests. A retained layout needs no transfer space.
 * Use its measured size to estimate growth of the local database on import.
 * Grades can download during that import. Share one WAL reserve across both.
 */
export function requiredArtifactFreeBytes(artifacts: readonly ArtifactSize[], retainedLayoutBytes?: number): number {
  let artifactBytes = retainedLayoutBytes ?? 0;
  let needsExactSizeReserve = retainedLayoutBytes !== undefined;
  for (const artifact of artifacts) {
    if (typeof artifact.uncompressedBytes === 'number' && artifact.uncompressedBytes > 0) {
      artifactBytes += artifact.uncompressedBytes + artifact.bytes;
      needsExactSizeReserve = true;
    } else {
      const multiplier =
        artifact.contentEncoding === 'gzip' ? GZIP_FREE_SPACE_SAFETY_MULTIPLIER : IDENTITY_FREE_SPACE_SAFETY_MULTIPLIER;
      artifactBytes += artifact.bytes * multiplier;
    }
  }
  return artifactBytes + (needsExactSizeReserve ? EXACT_FREE_SPACE_SLACK_BYTES : 0);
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
