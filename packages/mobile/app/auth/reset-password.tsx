import { useHeaderHeight } from 'expo-router/react-navigation';
import { Text } from '../../src/components/Text';
import { useTypographyStyles, type TypographyScale } from '../../src/hooks/use-typography-styles';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from '../../src/lib/auth-validation';
import { resetPassword } from '../../src/lib/auth';
import { useTheme } from '../../src/providers/theme-provider';
import { AuthFieldset } from '../../src/components/AuthFieldset';
import { Button } from '../../src/components/Button';
import { hapticLight } from '../../src/lib/haptics';
import { reportError } from '../../src/lib/error-reporting';
import { track } from '../../src/lib/analytics';

export default function ResetPasswordScreen() {
  const headerHeight = useHeaderHeight();
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('auth');
  const theme = useTheme();
  const router = useRouter();

  const { token, email } = useLocalSearchParams<{ token?: string; email?: string }>();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isLinkInvalid = !token || !email;
  const canSubmit = !submitting && password.length > 0 && confirmPassword.length > 0;

  async function onSubmit() {
    if (!canSubmit || isLinkInvalid) {
      return;
    }

    let hasError = false;
    if (password.length < PASSWORD_MIN_LENGTH) {
      setPasswordError(t('resetPassword.validation.passwordTooShort'));
      hasError = true;
    } else if (password.length > PASSWORD_MAX_LENGTH) {
      setPasswordError(t('resetPassword.validation.passwordTooLong'));
      hasError = true;
    }
    if (password !== confirmPassword) {
      setConfirmPasswordError(t('resetPassword.validation.passwordsMismatch'));
      hasError = true;
    }
    if (hasError) {
      return;
    }

    setPasswordError(null);
    setConfirmPasswordError(null);
    setFormError(null);
    setSubmitting(true);
    hapticLight();
    track('Password Reset Submitted', { flow: 'native' });

    try {
      const result = await resetPassword(email, token, password, confirmPassword);
      if (!result.success) {
        if (result.error === 'network') {
          setFormError(t('nativeStart.networkError'));
        } else if (result.status === 400) {
          setFormError(t('resetPassword.toasts.failed'));
        } else {
          reportError(new Error(`Reset password failed: ${result.error}`), {
            tags: { source: 'native-auth', flow: 'reset-password' },
            extra: { status: result.status, server_error: result.error },
          });
          setFormError(t('resetPassword.toasts.failed'));
        }
        return;
      }
      track('Password Reset Succeeded', { flow: 'native' });
      router.replace('/auth/login');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('resetPassword.heading') }} />
      <KeyboardAvoidingView
        keyboardVerticalOffset={headerHeight}
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {isLinkInvalid ? (
            <View style={styles.errorContainer}>
              <Text style={[styles.invalidLinkText, { color: theme.systemColors.label }]}>
                {t('resetPassword.invalidLink')}
              </Text>
              <Button title={t('resetPassword.back')} onPress={() => router.replace('/auth/login')} variant="text" />
            </View>
          ) : (
            <>
              <Text style={[styles.description, { color: theme.systemColors.secondaryLabel }]}>
                {t('resetPassword.description', { email })}
              </Text>

              <View style={styles.form}>
                <AuthFieldset
                  onSubmit={() => {
                    void onSubmit();
                  }}
                  fields={[
                    {
                      key: 'newPassword',
                      label: t('resetPassword.fields.newPassword'),
                      value: password,
                      onChangeText: (text) => {
                        setPassword(text);
                        if (passwordError) {
                          setPasswordError(null);
                        }
                      },
                      secureTextEntry: true,
                      autoCapitalize: 'none',
                      autoCorrect: false,
                      textContentType: 'newPassword',
                      autoComplete: 'new-password',
                      editable: !submitting,
                      error: passwordError ?? undefined,
                      showLabel: t('login.a11y.showPassword'),
                      hideLabel: t('login.a11y.hidePassword'),
                    },
                    {
                      key: 'confirmPassword',
                      label: t('resetPassword.fields.confirmPassword'),
                      value: confirmPassword,
                      onChangeText: (text) => {
                        setConfirmPassword(text);
                        if (confirmPasswordError) {
                          setConfirmPasswordError(null);
                        }
                      },
                      secureTextEntry: true,
                      autoCapitalize: 'none',
                      autoCorrect: false,
                      textContentType: 'newPassword',
                      autoComplete: 'new-password',
                      editable: !submitting,
                      error: confirmPasswordError ?? undefined,
                      showLabel: t('login.a11y.showPassword'),
                      hideLabel: t('login.a11y.hidePassword'),
                    },
                  ]}
                />

                {formError ? (
                  <Text
                    style={[styles.errorText, { color: theme.systemColors.error }]}
                    accessibilityLiveRegion="polite"
                  >
                    {formError}
                  </Text>
                ) : null}

                <Button
                  title={t('resetPassword.submit')}
                  onPress={() => {
                    void onSubmit();
                  }}
                  variant="filled"
                  size="large"
                  loading={submitting}
                  disabled={!canSubmit}
                  style={styles.submitButton}
                />

                <Button
                  title={t('resetPassword.back')}
                  onPress={() => router.replace('/auth/login')}
                  variant="text"
                  disabled={submitting}
                />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    container: { width: '100%', maxWidth: 672, alignSelf: 'center', flexGrow: 1, padding: 24, paddingTop: 16 },
    description: {
      fontSize: textStyles.subheadline.fontSize,
      lineHeight: textStyles.subheadline.lineHeight,
      marginBottom: 24,
    },
    form: { gap: 12 },
    submitButton: { alignSelf: 'stretch', marginTop: 4 },
    errorText: { fontSize: textStyles.subheadline.fontSize },
    errorContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
    invalidLinkText: {
      fontSize: textStyles.body.fontSize,
      textAlign: 'center',
      lineHeight: textStyles.body.lineHeight,
    },
  });
