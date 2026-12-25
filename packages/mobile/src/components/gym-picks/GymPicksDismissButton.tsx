import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ShelfDismissButton } from '../ShelfDismissButton';

/** The ✕ trailing a climber's "New here?" header: hides the shelf for that gym, here and on every other surface. */
export const GymPicksDismissButton = memo(function GymPicksDismissButton({
  onPress,
  testID,
}: {
  onPress: () => void;
  testID?: string;
}) {
  const { t } = useTranslation('boards');
  return <ShelfDismissButton onPress={onPress} accessibilityLabel={t('mobile.gymPicks.dismissAria')} testID={testID} />;
});
