import { useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import type { AccountEmailReply, AccountEmailRequest } from '@boardsesh/auth-protocol/account-email-client';
import { EMAIL_REGEX } from '../../lib/auth-validation';
import { WEB_BASE_URL } from '../../lib/env';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AuthFieldset } from '../AuthFieldset';
import { Button } from '../Button';
import { Text } from '../Text';

export type ChangeRequest = Extract<AccountEmailRequest, { action: 'change' }>;
export type EmailStatus = AccountEmailReply['status'];

export function AccountEmailError({ status }: { status: EmailStatus }) {
  const { t } = useTranslation('auth');
  const { systemColors } = useTheme();
  function message() {
    switch (status) {
      case 'rate_limited':
        return t('accountEmail.rateLimited');
      case 'invalid':
        return t('accountEmail.invalid');
      case 'conflict':
        return t('accountEmail.conflict');
      case 'expired':
        return t('accountEmail.expired');
      default:
        return t('accountEmail.unavailable');
    }
  }
  return (
    <Text accessibilityLiveRegion="polite" color={systemColors.error}>
      {message()}
    </Text>
  );
}

export function PasswordSetup({ onReturn, reset }: { onReturn?: () => void; reset?: boolean }) {
  const { t } = useTranslation('auth');
  const [failed, setFailed] = useState(false);
  const passwordUrl = reset ? `${WEB_BASE_URL}/auth/forgot-password` : `${WEB_BASE_URL}/settings#password`;

  async function open(destination: 'password' | 'support') {
    setFailed(false);
    try {
      if (destination === 'support') {
        await Linking.openURL('mailto:support@boardsesh.com');
      } else if (Platform.OS === 'web') {
        await Linking.openURL(passwordUrl);
      } else {
        // The app claims /settings as a universal link. A browser sheet
        // keeps first-password setup on the site and returns here on close.
        const { openBrowserAsync } = await import('expo-web-browser');
        await openBrowserAsync(passwordUrl);
        onReturn?.();
      }
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <Text>{reset ? t('accountEmail.resetRequired') : t('accountEmail.passwordRequired')}</Text>
      <Button
        title={reset ? t('forgotPassword.heading') : t('accountEmail.setPassword')}
        onPress={() => void open('password')}
      />
      <Button variant="text" title={t('accountEmail.support')} onPress={() => void open('support')} />
      {failed ? <AccountEmailError status="unavailable" /> : null}
    </>
  );
}

type Props = {
  email: string;
  initialAddress?: string;
  requestChange: (request: ChangeRequest) => Promise<AccountEmailReply>;
  onSent: (address: string) => void;
  onCancel?: () => void;
};

/** Signed out and signed in use the same form, with a session-bound transport in Settings. */
export function EmailChangeForm({ email, initialAddress, requestChange, onSent, onCancel }: Props) {
  const { t, i18n } = useTranslation('auth');
  const [newEmail, setNewEmail] = useState(initialAddress ?? '');
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<EmailStatus>();
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const address = newEmail.trim();
  const canSubmit = password.length > 0 && address.length > 0 && !sending;

  async function submit() {
    if (!canSubmit || busy.current) {
      return;
    }
    setError(undefined);
    if (!EMAIL_REGEX.test(address)) {
      setFieldError(t('login.validation.emailInvalid'));
      return;
    }
    if (normalizeAccountEmail(address) === normalizeAccountEmail(email)) {
      setFieldError(t('accountEmail.sameEmail'));
      return;
    }
    busy.current = true;
    setSending(true);
    try {
      const reply = await requestChange({
        action: 'change',
        email,
        newEmail: address,
        password,
        locale: i18n.language,
      });
      if (reply.status === 'sent' || reply.status === 'pending') {
        onSent(reply.pendingEmail ?? address);
      } else {
        setError(reply.status);
      }
    } finally {
      setPassword('');
      setSending(false);
      busy.current = false;
    }
  }

  return (
    <View style={{ gap: spacing[3] }}>
      {error === 'password_required' ? (
        <PasswordSetup />
      ) : (
        <>
          <AuthFieldset
            onSubmit={() => void submit()}
            fields={[
              {
                key: 'newEmail',
                testID: 'account-new-email',
                label: t('accountEmail.newEmail'),
                value: newEmail,
                onChangeText: (address) => {
                  setFieldError(undefined);
                  setNewEmail(address);
                },
                error: fieldError,
                autoComplete: 'off',
                keyboardType: 'email-address',
                autoCorrect: false,
                autoCapitalize: 'none',
                editable: !sending,
              },
              {
                key: 'password',
                testID: 'account-current-password',
                label: t('accountEmail.password'),
                value: password,
                onChangeText: setPassword,
                autoComplete: 'password',
                textContentType: 'password',
                secureTextEntry: true,
                showLabel: t('login.a11y.showPassword'),
                hideLabel: t('login.a11y.hidePassword'),
                autoCorrect: false,
                autoCapitalize: 'none',
                editable: !sending,
              },
            ]}
          />
          {error ? <AccountEmailError status={error} /> : null}
          <Button
            variant="filled"
            size="large"
            title={t('accountEmail.submit')}
            loading={sending}
            disabled={!canSubmit}
            onPress={() => void submit()}
          />
        </>
      )}
      {onCancel ? (
        <Button variant="text" title={t('accountEmail.cancel')} disabled={sending} onPress={onCancel} />
      ) : null}
    </View>
  );
}
