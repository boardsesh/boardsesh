import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { requestAccountEmail } from '@boardsesh/auth-protocol/account-email-client';
import { BACKEND_URL } from '../../lib/env';
import { requestSignInVerification, type VerificationDelivery } from '../../lib/sign-in-verification';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';
import { AccountEmailError, EmailChangeForm } from './EmailChangeForm';

type Props = {
  email: string;
  initialDelivery: VerificationDelivery;
  registration?: boolean;
  onSignIn: (email: string) => void;
};

/** Replaces the full login or signup form. The challenge and pending address stay local. */
export function EmailVerificationStep({ email, initialDelivery, registration, onSignIn }: Props) {
  const { t, i18n } = useTranslation('auth');
  const [editing, setEditing] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string>();
  const [{ status: delivery, legacy }, setDelivery] = useState(initialDelivery);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const busy = useRef(false);

  async function resend() {
    if (busy.current) {
      return;
    }
    if (pendingEmail) {
      // Reissuing a change requires another password check. A normal resend
      // would go to the original inbox instead.
      setEditing(true);
      return;
    }
    busy.current = true;
    setResending(true);
    try {
      const next = await requestSignInVerification(email, i18n.language);
      setDelivery(legacy && next.status !== 'sent' ? { ...next, legacy: true } : next);
      setResent(true);
    } finally {
      setResending(false);
      busy.current = false;
    }
  }

  return (
    <View style={{ gap: spacing[4] }} accessibilityLiveRegion="polite">
      <Text variant="title2" emphasized accessibilityRole="header">
        {editing ? t('accountEmail.useDifferent') : t('accountEmail.checkInbox')}
      </Text>
      {editing ? (
        <EmailChangeForm
          email={email}
          initialAddress={pendingEmail}
          requestChange={async (request) => {
            const result = await requestAccountEmail(BACKEND_URL, request);
            if (result.status === 'disabled') {
              setEditing(false);
              setDelivery(result);
            }
            return result;
          }}
          onCancel={() => setEditing(false)}
          onSent={(address) => {
            setPendingEmail(address);
            setEditing(false);
            setDelivery({ status: 'sent' });
            setResent(true);
          }}
        />
      ) : (
        <>
          <Text>
            {resent && delivery === 'sent'
              ? t('accountEmail.sent', { email: pendingEmail ?? email })
              : t('accountEmail.verifyToContinue', { email: pendingEmail ?? email })}
          </Text>
          {delivery === 'sent' ? <Text tone="secondary">{t('accountEmail.afterConfirm')}</Text> : null}
          {delivery === 'unavailable' ? (
            <Text>
              {registration && !resent ? t('login.signUp.verificationEmailNotSent') : t('verifyRequest.toasts.failed')}
            </Text>
          ) : null}
          {delivery === 'disabled' ? (
            <Text tone="secondary">{t('accountEmail.changesUnavailable')}</Text>
          ) : (
            <>
              {delivery !== 'sent' && delivery !== 'unavailable' ? <AccountEmailError status={delivery} /> : null}
              <Button
                title={t('accountEmail.resend')}
                variant="tonal"
                loading={resending}
                disabled={resending}
                onPress={() => void resend()}
              />
            </>
          )}
          {delivery !== 'disabled' && !pendingEmail && !legacy ? (
            <Button
              title={t('accountEmail.useDifferent')}
              variant="text"
              disabled={resending}
              onPress={() => setEditing(true)}
            />
          ) : null}
          <Button
            title={t('accountEmail.signIn')}
            variant="filled"
            disabled={resending}
            onPress={() => onSignIn(pendingEmail ?? email)}
          />
        </>
      )}
    </View>
  );
}
