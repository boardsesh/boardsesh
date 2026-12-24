import { Stack, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { HeaderLeadingButton } from '../../src/components/HeaderActionButtons';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { VideoReportsScreen } from '../../src/components/video-review/VideoReportsScreen';
import { useStackScreenOptions } from '../../src/hooks/use-stack-screen-options';

function VideoReportsRoute() {
  const { t } = useTranslation('video');
  const { t: tCommon } = useTranslation('common');
  const screenOptions = useStackScreenOptions();
  return (
    <>
      <Stack.Screen
        options={{
          ...screenOptions,
          title: t('review.title'),
          headerShown: true,
          headerLeft: () => (
            <HeaderLeadingButton
              kind="close"
              onPress={() => router.back()}
              accessibilityLabel={tCommon('ariaLabels.close')}
            />
          ),
        }}
      />
      <VideoReportsScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(VideoReportsRoute, { header: 'visible' });
