import { useTranslation } from 'react-i18next';
import { Button } from '../../Button';

type FollowClimberButtonViewProps = {
  name: string;
  /** A private account has been asked and has not said yes yet. */
  requested: boolean;
  loading: boolean;
  onPress: () => void;
};

/** The Follow button as it is drawn. Props only, so the stories show the same one. */
export function FollowClimberButtonView({ name, requested, loading, onPress }: FollowClimberButtonViewProps) {
  const { t } = useTranslation('session');
  const { t: tYou } = useTranslation('you');
  return (
    <Button
      title={requested ? t('mobile.climberLogs.followRequested') : tYou('mobile.social.followAction')}
      accessibilityLabel={requested ? undefined : tYou('mobile.social.followUser', { name })}
      variant="tonal"
      // The solid neutral capsule. The Liquid Glass one takes its body from what is
      // behind it, and on the sheet's own glass it reads as plain text.
      over="glass"
      size="small"
      minHeight={44}
      disabled={requested}
      loading={loading}
      onPress={onPress}
    />
  );
}
