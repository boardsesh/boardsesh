import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import { useSprayModerationAccess } from '../../lib/spray/use-spray-moderation';
import { Button } from '../Button';

/** The other queues, for the admins who may decide in them. Nothing for everyone else. */
export function ModerationQueueLinks() {
  const { t } = useTranslation('boards');
  const { t: video } = useTranslation('video');
  const router = useRouter();
  const { canReview: canReviewSpray } = useSprayModerationAccess();
  // Reports on videos, links, climbers, comments and gym notices are for global admins, and have no switch.
  const { isAdmin } = useIsAdmin();
  return (
    <>
      {canReviewSpray ? (
        <Button
          title={t('sprayModeration.queueTitle')}
          variant="tonal"
          onPress={() => router.push('/moderation/spray-walls')}
        />
      ) : null}
      {isAdmin ? (
        <>
          <Button title={video('review.title')} variant="tonal" onPress={() => router.push('/moderation/videos')} />
          <Button
            title={video('review.links.title')}
            variant="tonal"
            onPress={() => router.push('/moderation/links')}
          />
          <Button
            title={video('review.climbers.title')}
            variant="tonal"
            onPress={() => router.push('/moderation/climbers')}
          />
          <Button
            title={video('review.comments.title')}
            variant="tonal"
            onPress={() => router.push('/moderation/comments')}
          />
          <Button
            title={video('review.notices.title')}
            variant="tonal"
            onPress={() => router.push('/moderation/gym-notices')}
          />
        </>
      ) : null}
    </>
  );
}
