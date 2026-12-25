import { Stack, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { HeaderLeadingButton } from '../HeaderActionButtons';

function CloseButton() {
  const { t } = useTranslation('common');
  return <HeaderLeadingButton kind="close" onPress={() => router.back()} accessibilityLabel={t('ariaLabels.close')} />;
}

/** The way out of a root modal, for its `headerLeft`: UIKit gives a modal no back button. */
export const modalClose = () => <CloseButton />;

/** The bar of a moderation page. Each one is a root modal. */
export function ModerationHeader({ title }: { title: string }) {
  const screenOptions = useStackScreenOptions();
  return <Stack.Screen options={{ ...screenOptions, title, headerShown: true, headerLeft: modalClose }} />;
}
