// Where downloaded board artifacts live and which files the engine still uses.
//
// A module of its own rather than a line in `snapshot-source.ts` because the
// cache sweeper (`lib/sweep-caches.ts`) needs the names without pulling
// in snapshot-source, which statically imports `react-native` for
// `Platform.OS`. Under RN 0.86 that entry is Flow source, which Rolldown's
// collection-time scan cannot parse, so pulling it into the sweeper's graph
// broke four unrelated suites (see the `react-native` note in
// packages/mobile/vite.config.ts). Keep this file dependency-free.

// Cache-dir subfolder for downloaded artifacts. The engine ATTACHes the file,
// imports the scope's rows, then hands it back through `releaseArtifact`.
// Since issue #4310 a file the engine did NOT import survives to the next
// cycle, but it still lives under `Paths.cache`, not `Paths.document`: the OS
// may reclaim it under storage pressure and losing it costs a re-download,
// never data.
export const SNAPSHOT_DIR_NAME = 'board-snapshots';
export const COMPLETE_SIDECAR_SUFFIX = '.complete';

// One engine handle per destination, shared by all sizes of a layout.
// The downloader uses file URIs. The cache walker sees only the filename.
const activeSnapshots = new Set<string>();

function snapshotName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function holdSnapshot(uri: string): void {
  activeSnapshots.add(snapshotName(uri));
}

export function unholdSnapshot(uri: string): boolean {
  return activeSnapshots.delete(snapshotName(uri));
}

export function isSnapshotInUse(path: string): boolean {
  const name = snapshotName(path);
  const artifact = name.endsWith(COMPLETE_SIDECAR_SUFFIX) ? name.slice(0, -COMPLETE_SIDECAR_SUFFIX.length) : name;
  return activeSnapshots.has(artifact);
}
