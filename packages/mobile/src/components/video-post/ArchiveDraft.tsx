import { useEffect, useLayoutEffect, type ReactNode } from 'react';
import { useArchive } from '../../lib/attempts/use-archive';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import { useClimbVideoAccess } from './use-climb-video-access';

type Source = NonNullable<VideoDraft['archive']>;

type Props = {
  id: string;
  source: Source;
  onClose: () => void;
  children: (source: Source) => ReactNode;
};

/** The review route can outlive both the library selection and permission to post it. */
export default function ArchiveDraft({ id, source, onClose, children }: Props) {
  const archive = useArchive();
  const { canPost, canWatch } = useClimbVideoAccess();
  const allowed = canPost && canWatch && archive?.owner === source.owner && source.current();
  useEffect(() => {
    if (!allowed) {
      source.linked?.release();
      dropVideoDraft(id);
      onClose();
    }
  }, [allowed, id, onClose, source]);
  // What was filmed here is still a file, and it stays one while they look at it. After Post its job keeps it.
  useLayoutEffect(() => archive?.films.hold(), [archive]);
  return allowed ? children(source) : null;
}
