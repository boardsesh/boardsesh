import { Directory, File } from 'expo-file-system';
import type { Archive } from './archive';
import { parseRow } from './catalog';
import { finishRemoval } from './cleanup';
import { recoverCopies, sweepEarlier } from './copies';
import { healLinks } from './link-rows';
import { discardReview } from './review';
import { validId } from './types';

async function recoverMovie(archive: Archive, id: string, bytes: number): Promise<'ready' | 'missing' | null> {
  const file = archive.movie(id);
  const copy = new File(archive.root, id + '.copy');
  // Only an incomplete copy can be reclaimed. A camera take may be the only original.
  if (copy.exists && copy.size < bytes) {
    copy.delete();
  }
  const staged = copy.exists ? copy : new File(archive.root, id + '.incoming');
  if (!file.exists && staged.exists && staged.size === bytes) {
    await staged.move(file);
  }
  if (file.exists && file.size === bytes) {
    return 'ready';
  }
  if (!file.exists && !staged.exists) {
    return null;
  }
  archive.damaged.add(id);
  return 'missing';
}

export async function recoverArchive(archive: Archive) {
  // No live transfers at first open. Transfers use fresh UUIDs, never the final movie path.
  try {
    for (const entry of new Directory(archive.root).list()) {
      if (entry instanceof File && entry.name.startsWith('.transfer-') && validId(entry.name.slice(10))) {
        entry.delete();
      } else if (entry instanceof File && entry.name.endsWith('.repair') && validId(entry.name.slice(0, -7))) {
        archive.finishRepair(entry.name.slice(0, -7));
      } else if (entry instanceof File) {
        await sweepEarlier(archive, entry);
      }
    }
  } catch {
    // A locked scratch file can be retried at next launch.
  }
  // One that can't be read now stays where it is until the next start.
  await archive.links.list.restore().catch(() => {});
  await healLinks(archive.catalog.db);
  await recoverCopies(archive);
  const missing = await archive.catalog.db.getAllAsync<{ id: string }>(
    "SELECT id FROM clips WHERE state='missing' UNION ALL SELECT id FROM review WHERE state='missing'",
    [],
  );
  for (const { id } of missing) {
    archive.damaged.add(id);
  }
  for (const row of await archive.catalog.pending()) {
    archive.assertCurrent();
    try {
      const clip = parseRow(row);
      const file = archive.movie(clip.id);
      if (row.state === 'evicting') {
        await archive.catalog.setState(clip.id, file.exists ? 'ready' : 'remote');
      } else if (row.state === 'removing') {
        await finishRemoval(archive, clip.id);
      } else if (row.state === 'importing') {
        const recovered = await recoverMovie(archive, clip.id, clip.bytes);
        if (recovered) {
          await archive.catalog.setState(clip.id, recovered);
        } else {
          await archive.catalog.db.runAsync("DELETE FROM clips WHERE id=? AND state='importing'", [clip.id]);
        }
      }
    } catch {
      // Keep the journal intent. One unavailable file must not lock the entire library.
    }
  }
  const inbox = await archive.catalog.db.getAllAsync<{ id: string; bytes: number; state: string }>(
    "SELECT id,bytes,state FROM review WHERE state IN ('importing','removing')",
    [],
  );
  for (const { id, bytes, state } of inbox) {
    archive.assertCurrent();
    try {
      if (state === 'removing') {
        await discardReview(archive, id);
      } else {
        const recovered = await recoverMovie(archive, id, bytes);
        if (recovered) {
          await archive.catalog.db.runAsync('UPDATE review SET state=? WHERE id=?', [recovered, id]);
        } else {
          await archive.catalog.db.runAsync("DELETE FROM review WHERE id=? AND state='importing'", [id]);
        }
      }
    } catch {
      // Keep the journal intent until this account can access the file again.
    }
  }
}
