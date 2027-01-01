import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoPostConfirmed } from '@boardsesh/analytics';
import type { VideoEdit } from '@boardsesh/video-edit';
import { releaseClip } from '../../lib/temporary-share-image';
import { trackVideoImport } from '../../lib/track-video-import';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { draftJob } from './draft-job';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import type { LogToPost } from './use-log-to-post';
import type { ApprovedPlace } from './use-place-to-post';

type Place = {
  boardUuid: string | null;
  wallSizeId: number | null;
  logUuid: string | null;
  approve: () => ApprovedPlace | null;
} & Pick<LogToPost, 'begin'>;

/**
 * Posts the picked video, once, and closes the screen: from then on its job has the file. Until then the picker's
 * file is this screen's to clean up. A lent one stays with whoever lent it, because they can pick another climb.
 */
export function usePostDraft(
  draftId: string,
  draft: VideoDraft,
  { boardUuid, wallSizeId, logUuid, approve, begin }: Place,
  generation: number,
  onPosted: () => void,
) {
  const { t } = useTranslation('video');
  const { video, lender, archive } = draft;
  const { uri } = video;
  const [isPosted, setPosted] = useState(false);
  const isHandedOver = useRef(false);
  const isOurs = !lender && !archive;
  const linked = useRef(archive?.linked);
  useEffect(
    () => () => {
      dropVideoDraft(draftId);
      if (isHandedOver.current) {
        return;
      }
      if (isOurs) {
        releaseClip(uri, generation, false);
      }
      linked.current?.release();
    },
    [draftId, uri, generation, isOurs],
  );

  const post = useCallback(
    (edit: VideoEdit) => {
      if (isHandedOver.current || (archive && !archive.current())) {
        return;
      }
      isHandedOver.current = true;
      setPosted(true);
      // Once per yes: going on after a restart and Try again are up to the job. One of their private videos comes
      // from the library, and any other from a climb.
      trackVideoImport(videoPostConfirmed({ count: 1, surface: archive ? 'library' : 'climb' }));
      const place = archive ? approve() : null;
      const approved = archive && place ? { ...place, attempt: archive.attempt } : null;
      videoPostActions.add([
        draftJob({ draft, edit, boardUuid, wallSizeId, logUuid, approved, settle: begin(), generation, t }),
      ]);
      lender?.onPosted();
      onPosted();
    },
    [archive, draft, boardUuid, wallSizeId, logUuid, approve, begin, generation, t, lender, onPosted],
  );
  return { isPosted, post };
}
