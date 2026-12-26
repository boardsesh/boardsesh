import { randomUUID } from 'expo-crypto';
import type { Archive } from './archive';
import type { ClipRow } from './catalog';
import { manifestName, movieName } from './manifests';
import { validId } from './types';

function unavailable(): never {
  throw Object.assign(new Error('Reconnect the original folder'), { code: 'ERR_UNAVAILABLE' });
}

/**
 * A provider grant can change while the archive still names files at the previous location.
 * Reserve revision zero (never a recording revision) for a random folder marker. It contains
 * no account, recording or device information and survives removal of individual recordings.
 */
export async function confirmFolder(
  archive: Archive,
  names: ReadonlySet<string>,
  access:
    | 'remove'
    | { verify: (id: string, row: ClipRow) => Promise<void> }
    | { create: (name: string) => Promise<void> },
) {
  const prior = await archive.run(() => archive.catalog.setting('personal-folder'));
  if (prior && names.has(prior)) {
    return;
  }
  const linked = await archive.run(() =>
    archive.catalog.db.getAllAsync<{ id: string; synced: number | null }>(
      'SELECT id,synced FROM clips WHERE digest IS NOT NULL',
      [],
    ),
  );
  if (linked.length) {
    // Every completed transfer must still be present. A reservation can predate
    // both files if the app stopped between saving the digest and the first put.
    const acknowledged = linked.filter(({ synced }) => synced !== null);
    if (
      prior ||
      acknowledged.some(
        ({ id, synced }) => !synced || !names.has(movieName(id)) || !names.has(manifestName(id, synced)),
      )
    ) {
      unavailable();
    }
    // On upgrade the native layer still pins the consented SAF tree or Apple
    // identity. A new picker selection replaces that grant, so require proof
    // before saving consent. A filename alone is insufficient for a partial.
    if (access !== 'remove' && 'verify' in access && !acknowledged.length) {
      const pending = linked.find(({ id }) => names.has(movieName(id)));
      if (!pending) {
        unavailable();
      }
      const row = await archive.run(() => archive.catalog.find(pending.id));
      if (!row?.digest) {
        unavailable();
      }
      await access.verify(pending.id, row);
    }
  }
  // Removing an interrupted upload must work even if the provider is full.
  if (access === 'remove' || 'verify' in access) {
    return;
  }
  let marker = [...names].find((name) => name.endsWith('.0.json') && validId(name.slice(0, -7)));
  if (!marker) {
    marker = manifestName(randomUUID(), 0);
    await access.create(marker);
  }
  const name = marker;
  await archive.run(() =>
    archive.catalog.db.runAsync("INSERT OR REPLACE INTO preferences VALUES('personal-folder',?)", [name]),
  );
}

/** Exclusion and clearing the cloud badge are one crash-safe local intent.
 * The retained digest blocks local deletion until the provider removal finishes. */
export async function beginRemoteRemoval(archive: Archive, id: string, digest: string) {
  await archive.run(async () => {
    const { catalog } = archive;
    await catalog.db.execAsync('BEGIN IMMEDIATE');
    try {
      const row = await catalog.find(id);
      if (row?.state !== 'ready' || row.digest !== digest) {
        throw new Error('Recording changed');
      }
      await catalog.db.runAsync("INSERT OR REPLACE INTO preferences VALUES(?,'yes')", ['exclude:' + id]);
      await catalog.db.runAsync('UPDATE clips SET synced=NULL WHERE id=?', [id]);
      await catalog.db.execAsync('COMMIT');
    } catch {
      await catalog.db.execAsync('ROLLBACK');
      throw new Error('Removal paused');
    }
  });
}

export type Status = 'off' | 'active' | 'current' | 'pending' | 'permission' | 'space' | 'unavailable' | 'failed';

export function statusFor(error: unknown): Status {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'ERR_PERMISSION') {
    return 'permission';
  }
  if (code === 'ERR_NO_SPACE') {
    return 'space';
  }
  if (code === 'ERR_UNAVAILABLE') {
    return 'unavailable';
  }
  if (code === 'ERR_PENDING') {
    return 'pending';
  }
  return 'failed';
}
