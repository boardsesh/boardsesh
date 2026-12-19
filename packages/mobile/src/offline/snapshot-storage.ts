import { Directory, File, Paths } from 'expo-file-system';
import {
  isSnapshotEntryUsable,
  type SnapshotGradesArtifact,
  type SnapshotManifestEntry,
} from '@boardsesh/offline-sync';
import { expectedDecodedBytesFor, requiredArtifactFreeBytes } from './snapshot-artifact-size';
import {
  COMPLETE_SIDECAR_SUFFIX,
  holdSnapshot,
  isSnapshotInUse,
  SNAPSHOT_DIR_NAME,
  unholdSnapshot,
} from './snapshot-paths';

// How much of the cache directory retained artifacts may occupy, and the free
// space below which retention is abandoned entirely. Retaining a Kilter
// artifact is ~271 MB decompressed, which is worth it (it saves re-downloading
// 103 MB over a phone connection) but only while the device can spare it —
// offline mode's storage footprint is already a live complaint (issue #3647).
const RETENTION_BUDGET_BYTES = 400 * 1024 * 1024;
const RETENTION_FREE_SPACE_FLOOR_BYTES = 1.5 * 1024 * 1024 * 1024;

function requireFreeSpace(label: string, requiredBytes: number): void {
  const availableBytes = Paths.availableDiskSpace;
  if (!Number.isSafeInteger(availableBytes) || availableBytes < requiredBytes) {
    throw new Error(
      `snapshot download: insufficient disk space for ${label} ` +
        `(need ~${requiredBytes} bytes, have ${availableBytes} bytes free)`,
    );
  }
}

function snapshotDirectory(): Directory {
  return new Directory(Paths.cache, SNAPSHOT_DIR_NAME);
}

/** Inverse of `toSqlitePath`, for reconstructing a `File` from the plain path the engine hands back to `deleteArtifact`. */
function toFileUri(sqlitePath: string): string {
  return sqlitePath.startsWith('file://') ? sqlitePath : `file://${sqlitePath}`;
}

/** Best-effort delete — a leftover partial/bad file just wastes cache space until the OS reclaims it. */
export function safeDeleteFile(file: File): void {
  try {
    // `exists` is a synchronous property on SDK 57's File API (older expo-file-system
    // versions exposed an async `exists()` — revisit if the SDK pin moves).
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore — see above.
  }
}

// --- Retention (issue #4310) --------------------------------------------------

function sidecarFor(artifact: File): File {
  return new File(`${artifact.uri}${COMPLETE_SIDECAR_SUFFIX}`);
}

/** Delete an artifact and its completeness sidecar together — never one alone. */
function deleteArtifactWithSidecar(artifact: File): void {
  safeDeleteFile(sidecarFor(artifact));
  safeDeleteFile(artifact);
}

/**
 * True when this exact file was fully downloaded and verified in an earlier
 * cycle: the sidecar exists AND names the same `builtAt` the manifest is asking
 * for. A filename match alone is not enough — a crash between `create` and the
 * first byte leaves a plausible-looking name over an empty file.
 */
function hasCompleteSidecar(artifact: File, builtAt: string): boolean {
  try {
    const sidecar = sidecarFor(artifact);
    if (!sidecar.exists) {
      return false;
    }
    return sidecar.textSync().trim() === builtAt;
  } catch {
    return false;
  }
}

function writeCompleteSidecar(artifact: File, builtAt: string): void {
  try {
    const sidecar = sidecarFor(artifact);
    sidecar.create({ overwrite: true, intermediates: true });
    sidecar.writeSync(builtAt);
  } catch {
    // A missing sidecar only costs a re-download next cycle; never fail the
    // import over it.
  }
}

// Match only names this downloader generates. The timestamp can include one
// to six fractional digits. Pad it before comparing old and new builds.
function layoutBuild(uri: string) {
  const name = uri.slice(uri.lastIndexOf('/') + 1);
  const match = name.match(/^([a-z0-9]+-\d+)-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d)(?:-(\d{1,6}))?Z\.db$/i);
  if (!match) {
    return null;
  }
  return { prefix: match[1], stamp: match[2] + (match[3] ?? '').padEnd(6, '0') };
}

function cachedFiles(): File[] {
  try {
    return snapshotDirectory()
      .list()
      .filter((entry): entry is File => entry instanceof File);
  } catch {
    return [];
  }
}

/**
 * Reclaim superseded builds before the space check (#4390). A stale manifest
 * must never treat a newer file as superseded. An active file stays available
 * even if a newer build becomes available before the end of the cycle.
 */
function sweepSupersededArtifacts(keepFileName: string): void {
  const requested = layoutBuild(keepFileName);
  if (!requested) {
    return;
  }
  for (const file of cachedFiles()) {
    if (isSnapshotInUse(file.uri)) {
      continue;
    }
    const cached = layoutBuild(file.uri);
    if (cached && cached.prefix === requested.prefix && cached.stamp < requested.stamp) {
      deleteArtifactWithSidecar(file);
    }
  }
}

/**
 * The snapshot directory owns its own retention budget (#3647). Count the
 * kept layout, but never evict it. Skip active handles until release, when
 * unimported files rejoin the budget. Ignore unrelated files and sidecars.
 */
function evictionCandidates(keep: File, gradesUrisInUse?: ReadonlySet<string>) {
  const requested = layoutBuild(keep.uri);
  const survivors: { file: File; size: number; modifiedAt: number }[] = [];
  for (const artifact of cachedFiles()) {
    if (artifact.uri === keep.uri || isSnapshotInUse(artifact.uri) || gradesUrisInUse?.has(artifact.uri)) {
      continue;
    }
    const cached = layoutBuild(artifact.uri);
    if (!cached) {
      // Only the prefetch owner knows whether a grades file is still in use.
      // Release runs before the engine returns its grades handles.
      if (!gradesUrisInUse || !/\/board-snapshots-v1(?:-gzip)?-.+-grades-db\.db$/.test(artifact.uri)) {
        continue;
      }
      if (sidecarFor(artifact).exists) {
        continue;
      }
    }
    if (cached && requested && cached.prefix === requested.prefix && cached.stamp > requested.stamp) {
      continue;
    }
    survivors.push({ file: artifact, size: artifact.size, modifiedAt: artifact.lastModified ?? 0 });
  }
  return survivors.sort((left, right) => left.modifiedAt - right.modifiedAt);
}

/** Only spend another layout's cached download if the operation can fit. */
function reclaimShortfall(keep: File, gradesUrisInUse: ReadonlySet<string>, requiredBytes: number): void {
  let available = Paths.availableDiskSpace;
  if (!Number.isSafeInteger(available) || available < 0 || available >= requiredBytes) {
    return;
  }
  const candidates = evictionCandidates(keep, gradesUrisInUse);
  let reclaimable = candidates.reduce((sum, entry) => sum + entry.size, 0);
  for (const { file, size } of candidates) {
    if (available + reclaimable < requiredBytes) {
      break;
    }
    reclaimable -= size;
    deleteArtifactWithSidecar(file);
    // Deletions are best effort. The caller also verifies the actual free space.
    available = Paths.availableDiskSpace;
    if (!Number.isSafeInteger(available) || available < 0 || available >= requiredBytes) {
      break;
    }
  }
}

function sweepRetainedArtifacts(keep: File, gradesUrisInUse?: ReadonlySet<string>): void {
  // Apply the low-space floor after a transfer. Release reconciles only
  // the byte budget so interrupted layouts can survive a failed import.
  const freeBytes = gradesUrisInUse === undefined ? undefined : Paths.availableDiskSpace;
  const belowFreeSpaceFloor =
    freeBytes !== undefined &&
    Number.isSafeInteger(freeBytes) &&
    freeBytes >= 0 &&
    freeBytes < RETENTION_FREE_SPACE_FLOOR_BYTES;
  const survivors = evictionCandidates(keep, gradesUrisInUse);
  let retainedBytes = survivors.reduce((total, survivor) => total + survivor.size, keep.size);
  for (const survivor of survivors) {
    if (!belowFreeSpaceFloor && retainedBytes <= RETENTION_BUDGET_BYTES) {
      break;
    }
    deleteArtifactWithSidecar(survivor.file);
    retainedBytes -= survivor.size;
  }
}

function gradesFileName(key: string): string {
  const fileName = `${key.replace(/[^a-zA-Z0-9]/g, '-')}.db`;
  // Even a malformed manifest key must never target a layout's destination.
  return /^[a-z0-9]+-\d+-/i.test(fileName) ? `snapshot-grades-${fileName}` : fileName;
}

export async function deleteArtifact(filePath: string): Promise<void> {
  const uri = toFileUri(filePath);
  unholdSnapshot(uri);
  deleteArtifactWithSidecar(new File(uri));
}

/**
 * The engine is done with this artifact for the cycle. Imported → delete it,
 * the rows are in the database now. NOT imported → keep it: the cycle was cut
 * short (backgrounded, wiped, another scope failed) and re-downloading 103 MB
 * on the next wake is the failure this retention exists to remove (issue
 * #4310). Reconcile any files that could not be evicted while in use.
 */
export async function releaseArtifact(filePath: string, options: { imported: boolean }): Promise<void> {
  const uri = toFileUri(filePath);
  const wasActive = unholdSnapshot(uri);
  const file = new File(uri);
  if (options.imported) {
    deleteArtifactWithSidecar(file);
  } else if (wasActive && file.exists) {
    sweepRetainedArtifacts(file);
  }
}

export type SnapshotStorageRequest =
  | { kind: 'layout'; entry: SnapshotManifestEntry }
  | { kind: 'grades'; entry: SnapshotGradesArtifact };

function layoutFileName(entry: SnapshotManifestEntry): string {
  const safeBuiltAt = entry.builtAt.replace(/[^a-zA-Z0-9]/g, '-');
  return `${entry.boardType}-${entry.layoutId}-${safeBuiltAt}.db`;
}

/**
 * Prepare the exact destination and budget any pending grades alongside it.
 * A sibling size can already own the grades download. Only credit a complete
 * decoded file of that key, never a partial file or an alias of another key.
 */
export function prepareSnapshotStorage(
  request: SnapshotStorageRequest,
  label: string,
  gradesKeysInUse: readonly string[] = [],
) {
  const directory = snapshotDirectory();
  const layout = request.kind === 'layout' ? request.entry : undefined;
  const fileName = layout ? layoutFileName(layout) : gradesFileName(request.entry.key);
  const destination = new File(directory, fileName);
  if (layout) {
    sweepSupersededArtifacts(fileName);
  }

  const gradesUrisInUse = new Set(gradesKeysInUse.map((key) => new File(directory, gradesFileName(key)).uri));
  const grades = layout?.grades;
  const pendingGrades: SnapshotGradesArtifact[] = [];
  let gradesImportBytes = 0;
  if (grades && isSnapshotEntryUsable(grades)) {
    const gradesFile = new File(directory, gradesFileName(grades.key));
    if (!isSnapshotInUse(gradesFile.uri) && !gradesUrisInUse.has(gradesFile.uri) && !sidecarFor(gradesFile).exists) {
      safeDeleteFile(gradesFile);
    }
    const expectedBytes = expectedDecodedBytesFor(grades);
    if (gradesKeysInUse.includes(grades.key) && expectedBytes && gradesFile.size === expectedBytes) {
      gradesImportBytes = expectedBytes;
    } else {
      pendingGrades.push(grades);
    }
  }

  function checkImportSpace(file: File, bytesOnDisk: number, reused: boolean): void {
    const requiredBytes = requiredArtifactFreeBytes(pendingGrades, bytesOnDisk + gradesImportBytes);
    // A completed transfer can leave the phone below the retention floor.
    // Reclaim inactive files before refusing the import. On reuse, leave the
    // cache alone if the device already has enough room to proceed.
    if (layout && Paths.availableDiskSpace < requiredBytes) {
      reclaimShortfall(file, gradesUrisInUse, requiredBytes);
    } else if (layout && !reused) {
      sweepRetainedArtifacts(file, gradesUrisInUse);
    }
    requireFreeSpace(label, requiredBytes);
  }

  // Never discard a verified file just because there's no room to import it
  // today. The engine still runs quick_check and verifies the embedded metadata.
  if (layout && destination.exists && hasCompleteSidecar(destination, layout.builtAt)) {
    const retainedBytes = destination.size;
    const expectedBytes = expectedDecodedBytesFor(layout);
    if (retainedBytes > 0 && (expectedBytes === undefined || retainedBytes === expectedBytes)) {
      checkImportSpace(destination, retainedBytes, true);
      holdSnapshot(destination.uri);
      return { directory, destination, reused: true } as const;
    }
  }

  // Reclaim just the invalid destination before measuring the actual available
  // bytes. A best-effort delete may fail, so never assume any space was freed.
  deleteArtifactWithSidecar(destination);
  const requiredBytes = requiredArtifactFreeBytes([request.entry, ...pendingGrades], gradesImportBytes);
  if (layout) {
    reclaimShortfall(destination, gradesUrisInUse, requiredBytes);
  }
  requireFreeSpace(label, requiredBytes);

  function finishDownload(downloaded: File, bytesOnDisk: number): void {
    // A long transfer can lose its headroom to other writes. Preserve the
    // verified layout on refusal so the next attempt needs no network traffic.
    if (layout) {
      writeCompleteSidecar(downloaded, layout.builtAt);
    }
    try {
      checkImportSpace(downloaded, bytesOnDisk, false);
    } catch (error) {
      // Grades have no retention contract. The engine cannot clean up a file
      // it never received.
      if (!layout) {
        safeDeleteFile(downloaded);
      }
      throw error;
    }
    holdSnapshot(downloaded.uri);
  }

  return { directory, destination, reused: false, finishDownload } as const;
}
