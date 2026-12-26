import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { type Archive, useArchiveRevision } from '../../lib/attempts/use-archive';
import { filterProject, type AttemptFilters } from './attempt-view';

const PAGE = 40;

export function useAttempts(archive: Archive, project: AttemptProject, filters: AttemptFilters) {
  const revision = useArchiveRevision();
  const [retry, setRetry] = useState(0);
  const [angles, setAngles] = useState<number[]>([]);
  const [clips, setClips] = useState<Attempt[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const paging = useRef({ offset: 0, pending: false, more: true });
  const scope = useMemo(() => filterProject(project, filters), [project, filters]);

  const next = useCallback(async () => {
    const page = paging.current;
    if (!page.more || page.pending) {
      return;
    }
    page.pending = true;
    setLoading(true);
    try {
      const found = await archive.list({ ...scope, limit: PAGE, offset: page.offset });
      if (paging.current === page && archive.current()) {
        setClips((rows) => [...rows, ...found]);
        page.offset += found.length;
        page.more = found.length === PAGE;
      }
    } catch {
      if (paging.current === page) {
        page.more = false;
        setFailed(true);
      }
    } finally {
      if (paging.current === page) {
        page.pending = false;
        setLoading(false);
      }
    }
  }, [archive, scope]);
  useEffect(() => {
    let current = true;
    void archive
      .angles(project)
      .then((found) => {
        if (current && archive.current()) {
          setAngles(found);
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [archive, project, revision, retry]);
  useEffect(() => {
    setClips([]);
    setFailed(false);
    void next();
    return () => {
      paging.current = { offset: 0, pending: false, more: true };
    };
  }, [next, revision, retry]);
  const reload = useCallback(() => setRetry((count) => count + 1), []);
  return { clips, angles, loading, failed, next, reload };
}
