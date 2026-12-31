import { useEffect, useState } from 'react';
import { runParts } from '../../lib/attempts/import-pipeline/run-parts';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

const NO_PARTS: readonly string[] = [];
type Read = { archive: Archive; runId: string; ids: readonly string[] };

/** What was cut out of the videos of a run, also in an earlier visit. Null until that is read. */
export function useRunParts(archive: Archive, runId: string | null): readonly string[] | null {
  const revision = useArchiveRevision();
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    if (runId === null) {
      return;
    }
    let isHere = true;
    const load = async () => {
      const ids = await runParts(archive, runId).catch(() => null);
      if (isHere && archive.current()) {
        setRead((before) => {
          const known = before?.archive === archive && before.runId === runId ? before.ids : null;
          const now = ids ?? known ?? NO_PARTS;
          const isSame = known?.length === now.length && known.every((id, index) => id === now[index]);
          return isSame ? before : { archive, runId, ids: now };
        });
      }
    };
    void load();
    return () => {
      isHere = false;
    };
  }, [archive, runId, revision]);
  if (runId === null) {
    return NO_PARTS;
  }
  return read?.archive === archive && read.runId === runId ? read.ids : null;
}
