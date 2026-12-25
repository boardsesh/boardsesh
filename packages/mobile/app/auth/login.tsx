import { useHeaderHeight } from 'expo-router/react-navigation';
import { Text } from '../../src/components/Text';
import { useTypographyStyles, type TypographyScale } from '../../src/hooks/use-typography-styles';
import { PressableSurface } from '../../src/components/PressableSurface';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS, loginProviderProperties } from '@boardsesh/analytics';
import { requestSignInVerification, type VerificationDelivery } from '../../src/lib/sign-in-verification';
import { WaitingVideoLine } from '../../src/components/share-video/WaitingVideoLine';
import { EmailVerificationStep } from '../../src/components/auth/EmailVerificationStep';
import { classifyNativeAuthFailureReason } from '../../src/lib/native-auth-analytics';
import { formatDurationMinutes } from '../../src/lib/format-duration-minutes';
import { EMAIL_REGEX } from '../../src/lib/auth-validation';
import { useAuth } from '../../src/providers/auth-provider';
import { useTheme } from '../../src/providers/theme-provider';
import { useNativeOAuthSignIn } from '../../src/hooks/use-native-oauth-sign-in';
import { AuthFieldset } from '../../src/components/AuthFieldset';
import { Button } from '../../src/components/Button';
import { AppStorePrompt } from '../../src/components/AppStorePrompt';
import { track } from '../../src/lib/analytics';
import { useTrackLoginSucceeded } from '../../src/lib/login-analytics';
import { reportError } from '../../src/lib/error-reporting';
import { hapticLight } from '../../src/lib/haptics';
import { openDiscordInvite } from '../../src/lib/discord';
import { OAuthProviderButtons, useOAuthProviders } from '../../src/components/auth/OAuthProviderButtons';
import { readPostLoginReturnHref } from '../../src/lib/routing/anonymous-auth-gate';

export default function LoginScreen() {
  const headerHeight = useHeaderHeight();
  const styles = useTypographyStyles(createStyles);
  const { signInWithCredentials } = useAuth();
  const { t, i18n } = useTranslation('auth');
  const { t: tSession } = useTranslation('session');
  const theme = useTheme();
  const router = useRouter();
  // Web only: the climb a signed-out visitor arrived for, carried here as
  // `?next=`. This screen deliberately never navigates with it — AuthProvider's
  // `isAuthenticated && inAuthGroup` redirect reads the same value off the
  // location in the same commit, and a `router.replace` here would race it. The
  // one thing it owns is the sign-up hop, so someone who registers instead of
  // signing in comes back to the same climb. Constant `null` on native, which
  // keeps the call below literally `router.push('/auth/register')` there.
  const returnHref = readPostLoginReturnHref();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [verification, setVerification] = useState<{ email: string; delivery: VerificationDelivery }>();
  // Apple and Google sit above the email form, so their errors get their own
  // region under the buttons. One shared region below Sign in would put an
  // Apple failure off screen on a small phone.
  const [oauthError, setOAuthError] = useState<string | null>(null);
  const { signIn: handleOAuthSignIn, inProgress: oauthInProgress } = useNativeOAuthSignIn({
    setError: setOAuthError,
  });
  const trackLoginSucceeded = useTrackLoginSucceeded();

  const trimmedEmail = email.trim();
  const canSubmit = !submitting && trimmedEmail.length > 0 && password.length > 0;

  async function onSubmit() {
    if (!canSubmit) {
      return;
    }
    track(SHARED_EVENTS.AuthOptionTapped, { option: 'email_sign_in', screen: 'login' });
    setOAuthError(null);

    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setError(t('login.validation.emailInvalid'));
      return;
    }

    setError(null);
    setSubmitting(true);
    track(SHARED_EVENTS.LoginAttempted, { ...loginProviderProperties('credentials'), flow: 'native' });
    try {
      const result = await signInWithCredentials(trimmedEmail, password);
      if (!result.success) {
        if (
          result.status === 403 &&
          result.error === 'email_not_verified' &&
          (Platform.OS === 'web' || result.emailSent !== undefined)
        ) {
          setPassword('');
          // Native sends on the server. The browser credentials callback only
          // redirects, so send once here, never on render or on refocus.
          let delivery: VerificationDelivery = { status: result.emailSent ? 'sent' : 'unavailable' };
          if (Platform.OS === 'web') {
            delivery = await requestSignInVerification(trimmedEmail, i18n.language);
          }
          setVerification({ email: trimmedEmail, delivery });
          return;
        }
        const credentialsFailureReason = classifyNativeAuthFailureReason(result, 'credentials');
        track(SHARED_EVENTS.LoginFailed, {
          ...loginProviderProperties('credentials'),
          failure_reason: credentialsFailureReason,
          failure_detail: result.error,
        });
        if (result.error === 'network') {
          setError(t('nativeStart.networkError'));
        } else if (result.status === 401) {
          // Wrong email/password is a normal user error, not telemetry-worthy.
          setError(t('login.toasts.invalidCredentials'));
        } else if (result.status === 429) {
          const seconds = result.retryAfterSeconds;
          if (seconds === undefined) {
            setError(t('login.toasts.tooManyAttempts'));
          } else if (seconds < 60) {
            setError(t('login.toasts.retryInSeconds', { seconds }));
          } else {
            const duration = formatDurationMinutes(Math.ceil(seconds / 60), tSession);
            setError(t('login.toasts.retryAfter', { duration }));
          }
        } else {
          // An unexpected backend failure (5xx, malformed response, …) — report
          // it so a broken credentials endpoint is visible, not just a red toast.
          reportError(new Error(`Credentials sign-in failed: ${result.error}`), {
            tags: {
              source: 'native-auth',
              provider: 'credentials',
              flow: 'native',
              failure_reason: credentialsFailureReason,
            },
            extra: { status: result.status, server_error: result.error },
          });
          // Not `result.error`: on a non-JSON body that is the literal string
          // `HTTP <status>` (auth.ts), so a gateway 504 rendered "HTTP 504" in
          // the form — untranslated, and meaningless to a climber. The raw value
          // still rides along to Sentry above as `server_error`.
          setError(t('login.toasts.authFailed'));
        }
      } else if (Platform.OS === 'web') {
        trackLoginSucceeded({ ...loginProviderProperties('credentials'), flow: 'web', screen: 'login' });
      }
      // On success, AuthProvider flips isAuthenticated and the redirect handles navigation.
    } catch (signInError) {
      track(SHARED_EVENTS.LoginFailed, {
        ...loginProviderProperties('credentials'),
        failure_reason: 'exception',
      });
      throw signInError;
    } finally {
      setSubmitting(false);
    }
  }

  const oauthProviders = useOAuthProviders();
  const showSocialSignIn =
    oauthProviders.loading || oauthProviders.error || oauthProviders.apple || oauthProviders.google;

  if (verification) {
    return (
      <KeyboardAvoidingView
        keyboardVerticalOffset={headerHeight}
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <EmailVerificationStep
            email={verification.email}
            initialDelivery={verification.delivery}
            onSignIn={(address) => {
              setEmail(address);
              setVerification(undefined);
            }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      keyboardVerticalOffset={headerHeight}
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <View style={styles.header}>
          <Image
            source={require('../../assets/splash-icon.png')}
            style={styles.logo}
            contentFit="contain"
            accessible={false}
          />
          <Text style={[styles.title, { color: theme.brandColors.primary }]}>Boardsesh</Text>
          <Text emphasized style={[styles.tagline, { color: theme.systemColors.label }]} accessibilityRole="header">
            {t('nativeStart.tagline')}
          </Text>
          <Text style={[styles.subtitle, { color: theme.systemColors.secondaryLabel }]}>
            {t('nativeStart.taglineDetail')}
          </Text>
        </View>
        <WaitingVideoLine />

        {/* Apple and Google first: they are about 80% of sign-ins, and one tap
            covers new and returning climbers alike. Email stays open below. */}
        {showSocialSignIn && (
          <>
            <OAuthProviderButtons
              disabled={oauthInProgress}
              providers={oauthProviders}
              onSignIn={(provider) => {
                hapticLight();
                track(SHARED_EVENTS.AuthOptionTapped, { option: provider, screen: 'login' });
                setError(null);
                void handleOAuthSignIn(provider);
              }}
            />
            {oauthError ? (
              <Text style={[styles.errorText, styles.oauthErrorText]} accessibilityLiveRegion="polite">
                {oauthError}
              </Text>
            ) : null}

            <View style={styles.dividerRow}>
              <View style={[styles.dividerLine, { backgroundColor: theme.systemColors.separator }]} />
              <Text style={[styles.dividerLabel, { color: theme.systemColors.secondaryLabel }]}>
                {t('nativeStart.orUseEmail')}
              </Text>
              <View style={[styles.dividerLine, { backgroundColor: theme.systemColors.separator }]} />
            </View>
          </>
        )}

        <View style={styles.form}>
          <AuthFieldset
            onSubmit={() => {
              void onSubmit();
            }}
            fields={[
              {
                key: 'email',
                testID: 'auth-email-input',
                label: t('login.fields.email'),
                value: email,
                onChangeText: setEmail,
                placeholder: t('login.placeholders.email'),
                keyboardType: 'email-address',
                autoCapitalize: 'none',
                autoCorrect: false,
                textContentType: 'emailAddress',
                autoComplete: 'email',
                editable: !submitting,
              },
              {
                key: 'password',
                testID: 'auth-password-input',
                label: t('login.fields.password'),
                value: password,
                onChangeText: setPassword,
                placeholder: t('login.placeholders.password'),
                secureTextEntry: true,
                autoCapitalize: 'none',
                autoCorrect: false,
                textContentType: 'password',
                autoComplete: 'password',
                editable: !submitting,
                showLabel: t('login.a11y.showPassword'),
                hideLabel: t('login.a11y.hidePassword'),
              },
            ]}
          />
          <Button
            testID="auth-submit-button"
            title={t('nativeStart.signIn')}
            onPress={() => {
              void onSubmit();
            }}
            variant="filled"
            size="large"
            loading={submitting}
            disabled={!canSubmit}
            style={styles.submitButton}
          />
          {error ? (
            <Text style={styles.errorText} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          <PressableSurface
            onPress={() => {
              hapticLight();
              track(SHARED_EVENTS.AuthOptionTapped, { option: 'forgot_password', screen: 'login' });
              router.push('/auth/forgot-password');
            }}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            style={styles.forgotPasswordHit}
            accessibilityRole="link"
          >
            <Text style={[styles.forgotPasswordLink, { color: theme.systemColors.secondaryLabel }]}>
              {t('login.links.forgotPassword')}
            </Text>
          </PressableSurface>
        </View>

        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: theme.systemColors.secondaryLabel }]}>
            {t('login.links.noAccount')}{' '}
          </Text>
          <PressableSurface
            onPress={() => {
              hapticLight();
              track(SHARED_EVENTS.AuthOptionTapped, { option: 'create_account', screen: 'login' });
              router.push(returnHref ? { pathname: '/auth/register', params: { next: returnHref } } : '/auth/register');
            }}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            style={styles.footerLinkHit}
            accessibilityRole="link"
          >
            <Text emphasized style={[styles.footerLink, { color: theme.systemColors.accent }]}>
              {t('login.submit.signUp')}
            </Text>
          </PressableSurface>
        </View>

        {/* Last-resort help for someone stuck at the gate: opens our Discord in the
            browser. Sheet-free on purpose so nothing can block the login screen. */}
        <View style={styles.troubleRow}>
          <Text style={[styles.footerText, { color: theme.systemColors.secondaryLabel }]}>
            {t('login.links.troubleSigningIn')}{' '}
          </Text>
          <PressableSurface
            onPress={() => {
              hapticLight();
              void openDiscordInvite('login');
            }}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            style={styles.footerLinkHit}
            accessibilityRole="link"
          >
            <Text emphasized style={[styles.footerLink, { color: theme.systemColors.accent }]}>
              {t('login.links.discord')}
            </Text>
          </PressableSurface>
        </View>

        {/* Browser app on a phone only; nothing on native or on a desktop. Last
            on the screen so it never pushes the sign-in buttons down. */}
        <AppStorePrompt surface="login" />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    container: {
      width: '100%',
      maxWidth: 672,
      alignSelf: 'center',
      flexGrow: 1,
      justifyContent: 'center',
      padding: 24,
    },
    header: { alignItems: 'center', marginBottom: 32 },
    logo: { width: 96, height: 96, marginBottom: 16 },
    title: { fontSize: textStyles.largeTitle.fontSize, fontWeight: '700', marginBottom: 8 },
    tagline: { fontSize: textStyles.title3.fontSize, textAlign: 'center' },
    subtitle: {
      fontSize: textStyles.subheadline.fontSize,
      lineHeight: textStyles.subheadline.lineHeight,
      textAlign: 'center',
      marginTop: 6,
    },
    form: { gap: 12 },
    submitButton: { alignSelf: 'stretch', marginTop: 4 },
    errorText: {
      color: '#FF3B30',
      fontSize: textStyles.subheadline.fontSize,
      marginTop: 4,
    },
    oauthErrorText: { marginTop: 12 },
    dividerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginVertical: 24,
      gap: 12,
    },
    dividerLine: {
      flex: 1,
      height: StyleSheet.hairlineWidth,
    },
    // No extra opacity: secondaryLabel is already the dimmed system colour, and
    // dimming it again drops "or use email" below AA contrast in light mode.
    dividerLabel: {
      fontSize: textStyles.footnote.fontSize,
    },
    forgotPasswordHit: {
      alignSelf: 'center',
      marginTop: 4,
      minHeight: 44,
      justifyContent: 'center',
    },
    forgotPasswordLink: {
      fontSize: textStyles.subheadline.fontSize,
    },
    footer: {
      flexDirection: 'row',
      // A long translation ("Noch kein Konto? Registrieren") drops the link onto
      // its own line instead of running off the screen (HIG Localization: leave
      // room for text that grows).
      flexWrap: 'wrap',
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: 24,
    },
    troubleRow: {
      flexDirection: 'row',
      // A long translation ("Noch kein Konto? Registrieren") drops the link onto
      // its own line instead of running off the screen (HIG Localization: leave
      // room for text that grows).
      flexWrap: 'wrap',
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: 8,
    },
    footerText: { fontSize: textStyles.subheadline.fontSize, textAlign: 'center' },
    footerLink: { fontSize: textStyles.subheadline.fontSize },
    // Keeps the tappable area at the 44pt/48dp minimum.
    footerLinkHit: { minHeight: 44, justifyContent: 'center' },
  });
