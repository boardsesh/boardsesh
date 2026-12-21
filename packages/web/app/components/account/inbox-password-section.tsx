'use client';

import React, { useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';
import LocaleLink from '@/app/components/i18n/locale-link';
import type { PasswordSetupMode } from '@/app/lib/auth/password-setup.server';
import { guardedActionFetch } from '@/app/lib/auth/session-guard';

type SetupProps = { email: string; mode: Exclude<PasswordSetupMode, 'legacy'> };

/** No password input is shown until the owner opens the inbox link. */
export default function InboxPasswordSection({ email, mode }: SetupProps) {
  const { t } = useTranslation('settings');
  const { t: auth } = useTranslation('auth');
  const [phase, setPhase] = useState<'idle' | 'sending' | 'sent' | 'failed' | 'ineligible'>('idle');

  async function requestLink() {
    setPhase('sending');
    try {
      const response = await guardedActionFetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, firstPassword: true }),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (response.status === 409) {
        setPhase('ineligible');
      } else {
        setPhase(response.ok ? 'sent' : 'failed');
      }
    } catch {
      setPhase('failed');
    }
  }

  const needsSupport = mode === 'support' || phase === 'ineligible' || (mode === 'recovery' && !email);
  return (
    <Card>
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h5" component="h2">
            {t('firstPassword.title')}
          </Typography>
          {mode === 'challenge' && (
            <Button component={LocaleLink} href="/settings/first-password" variant="outlined">
              {auth('accountEmail.setPassword')}
            </Button>
          )}
          {needsSupport && (
            <>
              <Typography>{auth('accountEmail.setupSupport')}</Typography>
              <Button href="mailto:support@boardsesh.com">{auth('accountEmail.support')}</Button>
            </>
          )}
          {mode === 'recovery' && !needsSupport && (
            <>
              <Typography>{auth('accountEmail.setupLink', { email })}</Typography>
              {phase === 'sent' && (
                <Alert role="status" severity="success">
                  {auth('accountEmail.checkInbox')}
                </Alert>
              )}
              {phase === 'failed' && <Alert severity="error">{t('firstPassword.tryAgainSoon')}</Alert>}
              <Button variant="outlined" disabled={phase === 'sending'} onClick={() => void requestLink()}>
                {phase === 'sent' ? t('firstPassword.sendAgain') : t('firstPassword.send')}
              </Button>
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}
