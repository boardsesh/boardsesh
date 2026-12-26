import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useArchive } from '../../lib/attempts/use-archive';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import { useClimbVideoAccess } from './use-climb-video-access';

type Source = NonNullable<VideoDraft['archive']>;

type Props = {
  id: string;
  source: Source;
  onClose: () => void;
  children: (guarded: Source) => ReactNode;
};

/** The review route can outlive both the library selection and permission to post it. */
export default function ArchiveDraft({ id, source, onClose, children }: Props) {
  const archive = useArchive();
  const enabled = useFeatureFlag('attempt-publish') === true;
  const hosted = useFeatureFlag('hosted-beta') === true;
  const { canPost, canWatch } = useClimbVideoAccess();
  const allowed = enabled && hosted && canPost && canWatch && archive?.owner === source.owner && source.current();
  const active = useRef(false);
  // A pending export still holds the previous callback. Revoke it before the editor unmounts
  // and cancels the cut, even when a native completion races that cancellation.
  useLayoutEffect(() => {
    active.current = allowed;
    return () => {
      active.current = false;
    };
  }, [allowed]);
  useEffect(() => {
    if (!allowed) {
      source.linked?.release();
      dropVideoDraft(id);
      onClose();
    }
  }, [allowed, id, onClose, source]);
  // What was filmed here is still a file, and it stays one while it is being cut.
  useLayoutEffect(() => archive?.films.hold(), [archive]);
  const guarded = useMemo(() => ({ ...source, current: () => active.current && source.current() }), [source]);
  return allowed ? children(guarded) : null;
}
