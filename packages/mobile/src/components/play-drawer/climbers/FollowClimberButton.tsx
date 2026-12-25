import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FollowClimberButtonView } from './FollowClimberButtonView';
import type { ClimberLog } from './climber-log-model';
import { useToggleUserFollow } from '../../../lib/graphql/hooks';
import { hapticLight } from '../../../lib/haptics';

/**
 * Follow, on the row of a climber who sends what the viewer sends, and on a video. A private
 * account answers with a request instead of a follow, so the button then says it
 * has been sent. A failed tap leaves the button as it was, ready for another go.
 */
export const FollowClimberButton = memo(function FollowClimberButton({
  log,
  viewerId,
}: {
  log: Pick<ClimberLog, 'userId' | 'userDisplayName'>;
  viewerId: string | undefined;
}) {
  const { t } = useTranslation('session');
  const { mutate, isPending } = useToggleUserFollow(viewerId);
  const [requested, setRequested] = useState(false);
  const { userId } = log;
  const name = log.userDisplayName || t('mobile.climberLogs.unknownClimber');

  const follow = useCallback(() => {
    hapticLight();
    mutate({ userId, isFollowedByMe: false }, { onSuccess: ({ approved }) => setRequested(!approved) });
  }, [mutate, userId]);

  return <FollowClimberButtonView name={name} requested={requested} loading={isPending} onPress={follow} />;
});
