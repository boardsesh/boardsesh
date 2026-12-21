import { Directory, File, Paths } from 'expo-file-system';
import { DATABASE_NAME } from '../db/database-name';
import { SNAPSHOT_DIR_NAME } from './snapshot-paths';

// Matches spray-photo-store.ts. Keep this leaf independent of the photo store's
// privacy lifecycle and of the database connection it helps measure.
const SPRAY_PHOTO_DIRECTORY = 'spray-wall-photos';

export type OfflineDownloadStorageMeasurement = {
  mainDatabaseBytes?: number;
  walBytes?: number;
  shmBytes?: number;
  /** SQLite subtotal, including both sidecars, as on earlier releases. */
  databaseBytes?: number;
  artifactBytes?: number;
  photoBytes?: number;
  totalBytes?: number;
};

function measureEntryBytes(openEntry: () => File | Directory): number | undefined {
  try {
    // Native File.size masks some errors as zero. info() checks permissions.
    const metadata = openEntry().info();
    if (metadata.exists === false) {
      return 0;
    }
    const bytes = metadata.size;
    return typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : undefined;
  } catch {
    // Do not send exceptions or paths, or lose measurements for other files.
    return undefined;
  }
}

function sumKnownBytes(...sizes: (number | undefined)[]): number | undefined {
  let total = 0;
  for (const bytes of sizes) {
    if (bytes === undefined) {
      return undefined;
    }
    total += bytes;
  }
  return Number.isSafeInteger(total) ? total : undefined;
}

/**
 * Read logical lengths at lifecycle boundaries, never from a render loop.
 * Missing paths contribute zero. Analytics omits unreadable lengths and any
 * total that depends on them. These samples cannot establish a continuous peak.
 */
export function measureOfflineDownloadStorage(): OfflineDownloadStorageMeasurement {
  const sqliteFile = (name: string) => new File(Paths.document, 'SQLite', name);
  const mainDatabaseBytes = measureEntryBytes(() => sqliteFile(DATABASE_NAME));
  const walBytes = measureEntryBytes(() => sqliteFile(`${DATABASE_NAME}-wal`));
  const shmBytes = measureEntryBytes(() => sqliteFile(`${DATABASE_NAME}-shm`));
  const databaseBytes = sumKnownBytes(mainDatabaseBytes, walBytes, shmBytes);
  const artifactBytes = measureEntryBytes(() => new Directory(Paths.cache, SNAPSHOT_DIR_NAME));
  const photoBytes = measureEntryBytes(() => new Directory(Paths.document, SPRAY_PHOTO_DIRECTORY));
  const totalBytes = sumKnownBytes(databaseBytes, artifactBytes, photoBytes);
  return { mainDatabaseBytes, walBytes, shmBytes, databaseBytes, artifactBytes, photoBytes, totalBytes };
}
