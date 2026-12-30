import type { Archive } from '../archive';
import { notifyArchive } from '../changes';
import { undoFiledTrim } from './filed-trims';
import { listFiled, undoFiling, type FiledVideo, type UndoRefusal, type UndoResult } from './filings';

export type UndoneAll = { undone: string[]; refused: { id: string; reason: UndoRefusal }[] };

type Undoing = {
  /** Null while nobody is signed in. */
  library: () => Archive | null;
  isPosting: (videoId: string) => boolean;
  /** They are back in review. */
  onUndone: (ids: readonly string[]) => void;
};

/** What the last import filed without a tap, and the way back. It works after a restart too, with no run at work. */
export function createUndo({ library, isPosting, onUndone }: Undoing) {
  const takeBack = async (archive: Archive, ids: readonly string[]): Promise<UndoneAll> => {
    const all: UndoneAll = { undone: [], refused: [] };
    for (const id of ids) {
      const result = await undoFiling(archive, id, isPosting);
      if (result.isUndone) {
        all.undone.push(id);
      } else {
        all.refused.push({ id, reason: result.reason });
      }
    }
    if (all.undone.length && archive.current()) {
      onUndone(all.undone);
      notifyArchive();
    }
    return all;
  };
  /** Empty when the library can't be read. */
  const filedForYou = async (): Promise<FiledVideo[]> => {
    const archive = library();
    return archive ? listFiled(archive, isPosting).catch(() => []) : [];
  };
  return {
    filedForYou,
    undo: async (videoId: string): Promise<UndoResult> => {
      const archive = library();
      if (!archive) {
        return { isUndone: false, reason: 'not-filed' };
      }
      const [refused] = (await takeBack(archive, [videoId])).refused;
      return refused ? { isUndone: false, reason: refused.reason } : { isUndone: true };
    },
    /** All of a video again that was filed with a cut. It stays on its climb. */
    undoTrim: async (videoId: string): Promise<UndoResult> => {
      const archive = library();
      return archive ? undoFiledTrim(archive, videoId, isPosting) : { isUndone: false, reason: 'not-filed' };
    },
    /** Everything in `filedForYou`. One that can't be taken back doesn't hold up the others. */
    undoAll: async (): Promise<UndoneAll> => {
      const archive = library();
      return archive
        ? takeBack(
            archive,
            (await filedForYou()).map(({ id }) => id),
          )
        : { undone: [], refused: [] };
    },
  };
}
