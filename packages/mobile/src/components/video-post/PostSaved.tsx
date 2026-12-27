import { isWithinReach, oldestAttemptFirst, type Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { openPostSends, openSendsForInstagram } from './open-post-video';
import { SavedVideoActions } from './SavedVideoActions';
import { useCanPostSaved } from './use-can-post-saved';

/** From the videos they just saved to posting the sends among them. */
export function PostSaved({ archive, clips }: { archive: Archive; clips: readonly Attempt[] }) {
  const available = useCanPostSaved(archive);
  if (!archive.current()) {
    return null;
  }
  const sends = available ? clips.filter(eligibleSend) : [];
  // Instagram reviews each take, even if the climb already has a Boardsesh post.
  const reels = canDrawOnVideo()
    ? clips
        .filter((clip) => clip.outcome === 'send' && isWithinReach(clip, !!archive.sync?.enabled))
        .sort(oldestAttemptFirst)
    : [];
  const post = () => {
    if (archive.current()) {
      openPostSends(archive, sends, 'saved');
    }
  };
  return (
    <SavedVideoActions
      climbs={new Set(sends.map(sendSlot)).size}
      reels={reels.length}
      onPost={post}
      onReview={() => openSendsForInstagram(archive, reels)}
    />
  );
}
