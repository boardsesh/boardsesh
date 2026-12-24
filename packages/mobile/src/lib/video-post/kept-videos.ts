// The app's own copy of every video on its way to a climb. The picker's copy is in a cache folder
// that the phone may empty at any time, and an upload can take days when it waits for Wi-Fi.
//
// The copy is in the documents folder, which the phone leaves alone. On iPhone it costs almost
// nothing: the file system lets both files share their blocks. On Android it is a real second copy.
// The library can't keep a file out of an iCloud backup, so a backup made in the meantime holds it.

import { Directory, File, Paths } from 'expo-file-system';
import type { PostEngineIO } from './post-engine-io';

const FOLDER = 'video-posts';

const folderName = (owner: string) => owner.replace(/[^\w-]/g, '_');
const folderOf = (owner: string) => new Directory(Paths.document, FOLDER, folderName(owner));

export const keptVideo = (owner: string, file: string) => new File(folderOf(owner), file);

function sizeOf(file: () => File): number | null {
  try {
    const found = file();
    return found.exists ? found.size : null;
  } catch {
    return null;
  }
}

export const keptVideos = {
  sizeOf: (uri: string) => sizeOf(() => new File(uri)),
  nameFor: (id: string, uri: string) => `${id}.${/\.([a-z\d]+)$/i.exec(uri)?.[1]?.toLowerCase() ?? 'mp4'}`,
  async keep(uri: string, owner: string, file: string) {
    folderOf(owner).create({ intermediates: true, idempotent: true });
    // A copy, never a move: the picked file still goes to Instagram, and may be the climber's only one.
    await new File(uri).copy(keptVideo(owner, file));
  },
  keptSize: (owner: string, file: string) => sizeOf(() => keptVideo(owner, file)),
  sweep(owner: string, wanted: ReadonlySet<string>) {
    try {
      const folder = folderOf(owner);
      for (const entry of folder.exists ? folder.list() : []) {
        if (!wanted.has(entry.name)) {
          entry.delete();
        }
      }
    } catch {
      // The next start with a saved list sweeps again.
    }
  },
  clear(except: string | null) {
    try {
      const spared = except === null ? null : folderName(except);
      const everyone = new Directory(Paths.document, FOLDER);
      for (const folder of everyone.exists ? everyone.list() : []) {
        if (folder.name !== spared) {
          folder.delete();
        }
      }
    } catch {
      // The list that named them goes either way, and nobody else can open this app's folder.
    }
  },
} satisfies PostEngineIO['files'];
