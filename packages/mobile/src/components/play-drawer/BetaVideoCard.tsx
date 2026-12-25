import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../providers/toast-provider';
import { BetaVideoCardView, type BetaVideoCardViewProps } from './BetaVideoCardView';
import { openBetaLink } from './open-beta-link';
export {
  BETA_CARD_COMPACT_HEIGHT,
  BETA_CARD_COMPACT_WIDTH,
  BETA_CARD_HEIGHT,
  BETA_CARD_WIDTH,
} from './BetaVideoCardView';
export const BetaVideoCard = memo(function BetaVideoCard(
  props: Omit<BetaVideoCardViewProps, 'onPress' | 'onImageDisplayed' | 'onImageError'>,
) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const { link } = props;
  const onPress = useCallback(async () => {
    if (!(await openBetaLink(link))) {
      showToast(t('mobile.betaVideos.openError'), 'error');
    }
  }, [link, showToast, t]);
  return <BetaVideoCardView {...props} onPress={onPress} />;
});
