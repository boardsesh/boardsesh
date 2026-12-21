import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../providers/auth-provider';
import { useProfile } from '../../../lib/graphql/hooks';
import { scopedRouter as router } from '../../../lib/routing/scoped-navigation';
import { spacing } from '../../../theme/tokens';
import { Button } from '../../Button';
import { Text } from '../../Text';
import { ActivityIndicator } from '../../ActivityIndicator';
import { AccountEmailError, EmailChangeForm, PasswordSetup, type EmailStatus } from '../../auth/EmailChangeForm';
import { useAccountEmail } from './use-account-email';
import { SETTINGS_ROOT_ROUTES } from '../root/settings-pages';

export function ChangeEmailScreen() {
  const { isAuthenticated } = useAuth();
  const { t } = useTranslation('auth');
  const profile = useProfile({ enabled: isAuthenticated });
  const account = useAccountEmail(isAuthenticated ? (profile.data ?? undefined) : undefined);
  const { status } = account;
  const headerHeight = useHeaderHeight();

  function content() {
    if (!isAuthenticated) {
      return <Text>{t('error.messages.SessionRequired')}</Text>;
    }
    const missingProfile = profile.isError || (!profile.isPending && !profile.data?.id);
    // Before rollout the endpoint may be absent. A browser can only report
    // a failed preflight, so don't promise that retrying this link will work.
    if (!missingProfile && (status.data?.status === 'disabled' || status.data?.status === 'unavailable')) {
      return (
        <>
          <Text tone="secondary" accessibilityLiveRegion="polite">
            {t('accountEmail.changesUnavailable')}
          </Text>
          <Button
            title={t('accountEmail.backToAccount')}
            onPress={() => router.replace(SETTINGS_ROOT_ROUTES.account)}
          />
        </>
      );
    }
    if (missingProfile || status.isError || (!status.isPending && !status.data.email)) {
      return (
        <>
          <AccountEmailError status={status.data?.status ?? 'unavailable'} />
          <Button
            title={t('reauthenticate.retry')}
            onPress={() => void (missingProfile ? profile.refetch() : status.refetch())}
          />
        </>
      );
    }
    if (!status.data?.email) {
      return <ActivityIndicator />;
    }
    if (status.data.hasPassword === false || status.data.requiresPasswordReset) {
      return <PasswordSetup reset={status.data.requiresPasswordReset} onReturn={() => void status.refetch()} />;
    }
    return (
      <ChangeEmailFields
        key={`${profile.data?.id}:${account.generation}:${status.data.email}`}
        email={status.data.email}
        pendingEmail={status.data.pendingEmail}
        canResend={status.data.canResend !== false}
        update={account.update}
      />
    );
  }

  return (
    <KeyboardAvoidingView
      keyboardVerticalOffset={headerHeight}
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {content()}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ChangeEmailFields({
  email,
  pendingEmail,
  canResend,
  update,
}: {
  email: string;
  pendingEmail?: string;
  canResend: boolean;
  update: ReturnType<typeof useAccountEmail>['update'];
}) {
  const { t } = useTranslation('auth');
  const [resending, setResending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<EmailStatus>();

  async function cancel() {
    if (cancelling) {
      return;
    }
    setCancelling(true);
    const response = await update({ action: 'cancel' });
    setFeedback(response.status);
    setCancelling(false);
  }

  return (
    <>
      <Text variant="subheadline" tone="secondary">
        {t('accountEmail.currentEmail')}
      </Text>
      <Text emphasized selectable>
        {email}
      </Text>
      {feedback === 'cancelled' ? <Text accessibilityLiveRegion="polite">{t('accountEmail.cancelled')}</Text> : null}
      {feedback && feedback !== 'sent' && feedback !== 'cancelled' ? <AccountEmailError status={feedback} /> : null}
      {pendingEmail && (!resending || !canResend) ? (
        <>
          <Text accessibilityLiveRegion="polite">
            {feedback === 'sent'
              ? t('accountEmail.sent', { email: pendingEmail })
              : t('accountEmail.pending', { email: pendingEmail })}
          </Text>
          <Text tone="secondary">{t('accountEmail.keepCurrent')}</Text>
          {canResend && (
            <Button
              title={t('accountEmail.resend')}
              disabled={cancelling}
              onPress={() => {
                setFeedback(undefined);
                setResending(true);
              }}
            />
          )}
          <Button
            title={t('accountEmail.cancelChange')}
            disabled={cancelling}
            loading={cancelling}
            variant="text"
            onPress={() => void cancel()}
          />
        </>
      ) : (
        <>
          <Text tone="secondary">{t('accountEmail.notify')}</Text>
          <EmailChangeForm
            email={email}
            initialAddress={pendingEmail}
            requestChange={async (request) => {
              const result = await update(request);
              if (result.status === 'unavailable' && result.pendingEmail) {
                setResending(false);
                setFeedback('unavailable');
              }
              return result;
            }}
            onCancel={pendingEmail ? () => setResending(false) : undefined}
            onSent={() => {
              setFeedback('sent');
              setResending(false);
            }}
          />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { gap: spacing[4], padding: spacing[6], width: '100%', maxWidth: 672, alignSelf: 'center' },
});
