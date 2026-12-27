import { useCallback, useEffect, useMemo, useRef } from 'react';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import { cloudStage } from '../../lib/attempts/cloud-stage';
import type { Archive } from '../../lib/attempts/use-archive';
import { useCloudItem } from '../../lib/attempts/use-cloud-downloads';
import type { FileTold } from './use-attempt-source';

type Options<Told> = {
  /** What the phone said about it. */
  told: Told;
  /** They are looking at it, so its download goes before the others that wait. */
  isInFront: boolean;
  /** Opens it once more, without the network. */
  again: (isAsked: boolean) => void;
};

/**
 * What a page says about a video that is only in iCloud. There is one queue for the whole app, so a page only follows
 * its own video in there: how far it is, that it goes first while they look at it, and that it opens once it is in.
 */
export function useQueuedVideo<Told extends FileTold>(archive: Archive, id: string, options: Options<Told>) {
  const { told, isInFront, again } = options;
  const item = useCloudItem(archive, id);
  const isInCloud = told.kind === 'stuck' && told.code === 'cloud';
  // Once for each time it comes in. One that the phone didn't keep must not go round and round.
  const reopened = useRef<typeof item>(null);
  useEffect(() => {
    if (isInCloud && item?.state === 'done' && reopened.current !== item) {
      reopened.current = item;
      again(false);
    }
  }, [item, isInCloud, again]);
  const isNext = isInFront && isInCloud && item?.state === 'waiting';
  useEffect(() => {
    if (isNext) {
      cloudDownloads(archive).queue.putFirst([id]);
    }
  }, [archive, id, isNext]);
  const stop = useCallback(() => cloudDownloads(archive).cancel(id), [archive, id]);
  return useMemo(() => {
    const stage = isInCloud ? cloudStage(item) : null;
    if (!stage) {
      return told;
    }
    return stage.state === 'coming'
      ? { kind: 'coming' as const, fraction: stage.fraction, stop }
      : { kind: 'stuck' as const, code: stage.code };
  }, [isInCloud, item, stop, told]);
}
