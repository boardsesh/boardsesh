import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { CardActionRow } from '../CardActionRow';
import { Text } from '../Text';
import { useVideoPosting } from './video-posting';

type ReelLinkLineProps = { boardName: string; climbUuid: string; angle: number };

/** Under the beta cards, once + is for the climber's own video: the way to add a reel that is out there already. */
export const ReelLinkLine = memo(function ReelLinkLine({ boardName, climbUuid, angle }: ReelLinkLineProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const addLink = useVideoPosting()?.addLink;
  const press = useCallback(
    () => addLink?.({ boardName, climbUuid, angle, isOwnVideo: true }),
    [addLink, boardName, climbUuid, angle],
  );
  if (!addLink) {
    return null;
  }
  const question = t('link.already');
  return (
    <CardActionRow
      leading={
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {question}
        </Text>
      }
      leadingKey={question}
      primary={{ title: t('link.addTheLink'), onPress: press, variant: 'text', size: 'small' }}
      style={{ paddingTop: spacing[2] }}
      testID="reel-link-line"
    />
  );
});
