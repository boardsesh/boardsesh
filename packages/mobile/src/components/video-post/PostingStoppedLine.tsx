import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { useClimbVideoAccess } from './use-climb-video-access';

/**
 * Under the beta cards, for a climber an admin stopped from posting. "Add video" is gone for them, and
 * nothing else in the app would say why.
 */
export const PostingStoppedLine = memo(function PostingStoppedLine() {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { postingStopped, canWatch } = useClimbVideoAccess();
  // Without videos on climbs there is no "Add video" for anybody, so nothing to explain.
  if (!postingStopped || !canWatch) {
    return null;
  }
  return (
    <Text variant="footnote" color={systemColors.secondaryLabel} style={{ paddingTop: spacing[2] }}>
      {t('sent.reason.stopped')}
    </Text>
  );
});
