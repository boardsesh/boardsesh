'use client';

import ReferralPrompt from '@/app/components/referrals/referral-prompt';

import ConsentSettingsCard from '@/app/components/consent/consent-settings-card';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import Box from '@mui/material/Box';
import MuiDivider from '@mui/material/Divider';
import Typography from '@mui/material/Typography';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import { useSession } from 'next-auth/react';
import { useLocaleRouter } from '@/app/lib/i18n/use-locale-router';
import { localeHref } from '@/app/lib/i18n/locale-href';
import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from '@/app/lib/i18n/config';
import { useTranslation } from 'react-i18next';
import Logo from '@/app/components/brand/logo';
import ControllersSection from '@/app/components/account/controllers-section';
import SetPasswordSection from '@/app/components/account/set-password-section';
import InboxPasswordSection from '@/app/components/account/inbox-password-section';
import type { PasswordSetupMode } from '@/app/lib/auth/password-setup.server';
import SignInMethodsSection from '@/app/components/account/sign-in-methods-section';
import ConnectedAppsSection from '@/app/components/account/connected-apps-section';
import AccountEmailSection from '@/app/components/account/account-email-section';
import BackButton from '@/app/components/back-button';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { buildAppHandoffUrl } from '@/app/lib/app-handoff';
import { guardedActionFetch, isReloadRequired, isSessionSuperseded } from '@/app/lib/auth/session-guard';
import ReloadPageAlert from '@/app/components/account/reload-page-alert';
import LocaleLink from '@/app/components/i18n/locale-link';

/**
 * Web settings also offers actions the app can't do: register an ESP32 controller
 * (Web Bluetooth/serial hardware that never moved to the SPA) and set a first
 * password for an OAuth-only account (the app has reset-password, not
 * set-password). Profile, board accounts and account deletion all live in the
 * app now — W-21 (#4440).
 *
 * The destination is named explicitly rather than mirroring this pathname: the
 * two `/settings` routes are the same idea on different origins, but the app's
 * is a real SPA route and this one is the www page pointing at it. The helper is
 * still the right call for the origin half — it trims a trailing slash off
 * `NEXT_PUBLIC_APP_URL`, which local Expo-web work routinely sets.
 */
const APP_SETTINGS_URL = buildAppHandoffUrl('/settings');

type UserProfile = {
  id: string;
  email: string;
  hasPassword: boolean;
  linkedProviders: string[];
};

type SettingsPageContentProps = {
  /**
   * Under `AUTH_BROWSER_SESSION_MODE=better-auth` (#7596 B5e2) the sign-in
   * methods card replaces the set-password card. Off, the page is as before.
   */
  signInMethods?: boolean;
  passwordSetup?: PasswordSetupMode;
};

export default function SettingsPageContent({
  signInMethods = false,
  passwordSetup = 'legacy',
}: SettingsPageContentProps = {}) {
  const { data: session, status, update } = useSession();
  const router = useLocaleRouter();
  const { t, i18n } = useTranslation('settings');
  const activeLocale: Locale = isSupportedLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE;
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const viewer = JSON.stringify([session?.user?.id, session?.authSessionId]);
  const [passwordCheck, setPasswordCheck] = useState<{ viewer: string; required?: boolean }>();
  const onResetRequired = useCallback((required?: boolean) => setPasswordCheck({ viewer, required }), [viewer]);
  const profileRevision = useRef(0);
  const [reloadRequired, setReloadRequired] = useState(false);
  const { showMessage } = useSnackbar();

  // Redirect unauthenticated users to login with a return URL
  useEffect(() => {
    if (status === 'unauthenticated') {
      const callback = encodeURIComponent(localeHref('/settings', activeLocale));
      router.push(`/auth/login?callbackUrl=${callback}`);
    }
  }, [status, router, activeLocale]);

  const fetchProfile = useCallback(async () => {
    const request = ++profileRevision.current;
    try {
      const response = await guardedActionFetch('/api/internal/profile');
      if (!response.ok) {
        throw new Error('Failed to fetch profile');
      }
      const refreshedProfile = await response.json();
      if (request === profileRevision.current) {
        setProfile(refreshedProfile);
      }
    } catch (error) {
      if (request !== profileRevision.current || isSessionSuperseded(error)) {
        return;
      }
      if (isReloadRequired(error)) {
        setReloadRequired(true);
        return;
      }
      console.error('Failed to fetch profile:', error);
      showMessage(t('loading.profileError'), 'error');
    } finally {
      if (request === profileRevision.current) {
        setLoading(false);
      }
    }
  }, [showMessage, t]);

  const refreshAccount = useCallback(async () => {
    await update();
    await fetchProfile();
  }, [update, fetchProfile]);

  // Email and first-password links may be confirmed in another tab.
  useEffect(() => {
    if (status === 'authenticated') {
      void fetchProfile();
      window.addEventListener('focus', fetchProfile);
      return () => {
        ++profileRevision.current;
        window.removeEventListener('focus', fetchProfile);
      };
    }
  }, [status, fetchProfile]);

  if (status === 'loading' || loading) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          paddingTop: 'var(--global-header-height)',
          background: 'var(--semantic-background)',
        }}
      >
        <Box
          component="main"
          sx={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            minHeight: '100vh',
          }}
        >
          <CircularProgress size={48} />
        </Box>
      </Box>
    );
  }

  if (status === 'unauthenticated') {
    return null;
  }

  // A stored credential may predate the first verified provider sign-in.
  // Wait for this session's policy before advertising it as a sign-in method.
  const resetRequired = passwordCheck?.viewer === viewer ? passwordCheck.required : undefined;
  const hidePassword = resetRequired ?? (passwordSetup !== 'legacy' && profile?.hasPassword !== false);
  const setup =
    passwordSetup === 'recovery' &&
    !profile?.linkedProviders.some((provider) => provider === 'apple' || provider === 'google')
      ? 'support'
      : passwordSetup;

  return (
    // Page-level translate="no" was removed because it blocked browser
    // translation of every static UI label on this page. The error boundary
    // (app/error.tsx) auto-recovers from any residual translator-DOM
    // NotFoundError (issue #2064).
    <Box
      sx={{
        minHeight: '100vh',
        paddingTop: 'var(--global-header-height)',
        background: 'var(--semantic-background)',
      }}
    >
      <Box
        component="header"
        sx={{
          background: 'var(--semantic-surface)',
          padding: '0 16px',
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          boxShadow: 'var(--shadow-xs)',
          height: 64,
        }}
      >
        <BackButton />
        <Logo size="sm" showText={false} />
        <Typography variant="h4" sx={{ margin: 0, flex: 1 }}>
          {t('title')}
        </Typography>
      </Box>

      <Box
        component="main"
        sx={{
          padding: '24px',
          maxWidth: 600,
          margin: '0 auto',
          width: '100%',
        }}
      >
        {reloadRequired && <ReloadPageAlert />}
        <Button component={LocaleLink} href="/auth/signout" variant="outlined" fullWidth sx={{ mb: 2 }}>
          {t('signOut')}
        </Button>
        <ConsentSettingsCard />
        <ReferralPrompt settings />
        <MuiDivider sx={{ my: 2 }} />
        <AccountEmailSection
          key={viewer}
          hasPassword={profile?.hasPassword ?? false}
          supportOnly={setup === 'support'}
          onResetRequired={onResetRequired}
        />
        <Box id="password">
          {signInMethods && <SignInMethodsSection supportOnly={setup === 'support'} hidePassword={hidePassword} />}
          {!hidePassword && (!signInMethods || setup === 'support') && !profile?.hasPassword && setup !== 'legacy' && (
            <InboxPasswordSection key={profile?.email} mode={setup} email={profile?.email || ''} />
          )}
          {!hidePassword && !signInMethods && (profile?.hasPassword || setup === 'legacy') && (
            <SetPasswordSection
              hasPassword={profile?.hasPassword ?? false}
              userEmail={profile?.email || session?.user?.email || ''}
              linkedProviders={profile?.linkedProviders ?? []}
              expectedSession={{
                userId: profile?.id ?? session?.user?.id ?? '',
                authSessionId: session?.authSessionId ?? '',
              }}
              onAccountChanged={refreshAccount}
              onPasswordSet={fetchProfile}
            />
          )}
        </Box>

        {/* Draws its own divider, and nothing at all while it has nothing to show. */}
        <ConnectedAppsSection />

        <MuiDivider sx={{ my: 2 }} />

        <ControllersSection />

        <MuiDivider sx={{ my: 2 }} />

        {/* Everything this page used to carry now lives in the app, so point
            people there by name rather than leaving them to guess. Same-tab
            `component="a"`, matching the two other www→app CTAs
            (`start-climbing-button.tsx`, `playlists/library-page-content.tsx`).
            No open-in-new glyph, because it does not open a new tab. */}
        <Card>
          <CardContent>
            <Typography variant="h5">{t('appHandoff.title')}</Typography>
            <Typography variant="body2" component="span" color="text.secondary" sx={{ display: 'block', mb: 3 }}>
              {t('appHandoff.subtitle')}
            </Typography>
            <Button component="a" variant="contained" href={APP_SETTINGS_URL} fullWidth>
              {t('appHandoff.cta')}
            </Button>
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
