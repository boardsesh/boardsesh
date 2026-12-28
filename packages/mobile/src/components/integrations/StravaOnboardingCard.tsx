// The session summary's Strava offer, as a pure view. The host
// (PostSessionStravaPrompt) owns eligibility, the connect, the upload and the
// sheet; this only draws a phase.
//
// One obvious thing to tap: Strava's own unmodified Connect artwork. The body
// is the consent line: it says new sessions upload by themselves before the
// tap, which is what lets the connect turn automatic uploads on.

import { memo } from 'react';
import { Image, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Text } from '../Text';
import { Button } from '../Button';
import { CardActionRow } from '../CardActionRow';
import { TextAction } from '../TextAction';
import { ActivityIndicator } from '../ActivityIndicator';
import { PromptCardShell } from '../offline/PromptCardShell';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { STRAVA_ORANGE } from './strava-brand';
import { shouldShowSpotsLine, type StravaPromptPhase } from './strava-prompt-machine';
import type { SessionUploadStatus } from './SessionShareCardSheetView';

export type StravaOnboardingPhase = Exclude<StravaPromptPhase, 'hidden'>;

export type StravaOnboardingCardProps = {
  phase: StravaOnboardingPhase;
  /** Open athlete slots; the line shows only for 1 to 25. */
  remainingSlots: number | null;
  /** `connected` only. */
  uploadStatus?: SessionUploadStatus;
  onConnect: () => void;
  onNotNow: () => void;
  onNever: () => void;
  onAcknowledgeFull: () => void;
  onOpenCard: () => void;
  /** With `onLayout`, lets the host tell when the offer is on screen. */
  viewRef?: React.Ref<React.ComponentRef<typeof View>>;
  onLayout?: () => void;
  style?: StyleProp<ViewStyle>;
};

function connectedLine(status: SessionUploadStatus, t: TFunction<'session'>): string {
  switch (status) {
    case 'uploading':
      return t('summary.stravaOnboarding.connectedLine');
    case 'waiting':
      return t('summary.stravaOnboarding.connectedLineWaiting');
    case 'done':
      return t('summary.stravaOnboarding.connectedLineDone');
    case 'failed':
      return t('summary.stravaOnboarding.connectedLineFailed');
    case 'uncertain':
      return t('summary.stravaOnboarding.connectedLineUncertain');
    case 'off':
      return t('summary.stravaOnboarding.connectedLineOff');
  }
}

function StravaOnboardingCardComponent({
  phase,
  remainingSlots,
  uploadStatus = 'uploading',
  onConnect,
  onNotNow,
  onNever,
  onAcknowledgeFull,
  onOpenCard,
  viewRef,
  onLayout,
  style,
}: StravaOnboardingCardProps) {
  const { t } = useTranslation('session');
  const { t: tSettings } = useTranslation('settings');
  const { brandColors, systemColors } = useTheme();

  if (phase === 'connected') {
    return (
      <PromptCardShell
        icon="success"
        iconColor={brandColors.success}
        title={tSettings('integrations.toast.connected')}
        style={style}
        testID="strava-onboarding-card"
      >
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {connectedLine(uploadStatus, t)}
        </Text>
        <View style={styles.leading}>
          <TextAction label={t('summary.stravaOnboarding.howToAddCard')} onPress={onOpenCard} />
        </View>
      </PromptCardShell>
    );
  }

  if (phase === 'full') {
    return (
      <PromptCardShell
        icon="share"
        title={t('summary.stravaOnboarding.title')}
        style={style}
        testID="strava-onboarding-card"
      >
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {t('summary.stravaOnboarding.full')}
        </Text>
        <CardActionRow
          primary={{
            title: t('summary.stravaOnboarding.ok'),
            variant: 'text',
            size: 'small',
            onPress: onAcknowledgeFull,
          }}
        />
      </PromptCardShell>
    );
  }

  const connecting = phase === 'connecting';
  return (
    <PromptCardShell
      viewRef={viewRef}
      onLayout={onLayout}
      icon="share"
      title={t('summary.stravaOnboarding.title')}
      style={style}
      testID="strava-onboarding-card"
    >
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {t('summary.stravaOnboarding.body')}
      </Text>
      <View style={styles.connectRow}>
        {/* Strava's artwork stays unmodified: no ripple, scaling or disabled opacity. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tSettings('integrations.strava.connect')}
          accessibilityState={{ busy: connecting }}
          onPress={onConnect}
          disabled={connecting}
          testID="strava-onboarding-connect"
        >
          <Image
            source={require('../../../assets/strava/connect-with-strava.png')}
            style={styles.connectArtwork}
            accessible={false}
          />
        </Pressable>
        {connecting ? <ActivityIndicator color={STRAVA_ORANGE} /> : null}
      </View>
      {phase === 'error' ? (
        <Text variant="footnote" color={brandColors.error}>
          {t('summary.stravaOnboarding.connectFailed')}
        </Text>
      ) : null}
      {shouldShowSpotsLine(remainingSlots) ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('summary.stravaOnboarding.spotsLeft', { count: remainingSlots })}
        </Text>
      ) : null}
      <View style={styles.dismissRow}>
        <Button
          title={t('summary.stravaOnboarding.notNow')}
          variant="text"
          size="small"
          onPress={onNotNow}
          disabled={connecting}
        />
        <Button
          title={t('summary.stravaOnboarding.never')}
          variant="text"
          size="small"
          onPress={onNever}
          disabled={connecting}
        />
      </View>
    </PromptCardShell>
  );
}

export const StravaOnboardingCard = memo(StravaOnboardingCardComponent);

const styles = StyleSheet.create({
  connectRow: {
    marginTop: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  // The official artwork's own size (assets/strava/connect-with-strava.png).
  connectArtwork: {
    width: 237,
    height: 48,
  },
  leading: {
    alignItems: 'flex-start',
  },
  dismissRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
