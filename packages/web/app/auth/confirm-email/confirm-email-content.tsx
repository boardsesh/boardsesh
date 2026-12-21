'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { requestAccountEmail, type AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import LocaleLink from '@/app/components/i18n/locale-link';
import { getBackendHttpUrl } from '@/app/lib/backend-url';

export default function ConfirmEmailContent() {
  const { t } = useTranslation('auth');
  const token = useRef<string | null>(null);
  const [status, setStatus] = useState<AccountEmailReply['status'] | 'loading' | 'submitting' | 'ready'>('loading');

  useEffect(() => {
    // Reading the link never spends it. Remove it before the user takes any action.
    if (token.current !== null) {
      return;
    }
    const parts = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    const candidate = parts.get('token');
    if (!candidate || parts.getAll('token').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(candidate)) {
      setStatus('invalid');
      return;
    }
    token.current = candidate;
    setStatus('ready');
  }, []);

  const completed = status === 'confirmed';
  const expired = status === 'invalid' || status === 'expired' || status === 'conflict';
  const busy = status === 'loading' || status === 'submitting';
  function errorMessage() {
    if (status === 'rate_limited') {
      return t('accountEmail.rateLimited');
    }
    if (status === 'conflict') {
      return t('accountEmail.conflict');
    }
    return expired ? t('accountEmail.expired') : t('accountEmail.unavailable');
  }

  async function confirm() {
    if (!token.current || busy) {
      return;
    }
    setStatus('submitting');
    const reply = await requestAccountEmail(getBackendHttpUrl(), { action: 'confirm', token: token.current });
    if (reply.status === 'confirmed') {
      token.current = '';
    }
    setStatus(reply.status);
  }

  return (
    <Box
      component="main"
      sx={{ maxWidth: 448, px: 3, mx: 'auto', pt: 'calc(var(--global-header-height) + var(--spacing-8))' }}
    >
      <Card>
        <CardContent>
          <Stack spacing={3}>
            <Typography component="h1" variant="h4">
              {completed ? t('accountEmail.confirmed') : t('accountEmail.confirm')}
            </Typography>
            {completed ? (
              <Alert severity="success" role="status">
                {t('accountEmail.afterConfirm')}
              </Alert>
            ) : (
              <>
                {!busy && status !== 'ready' && <Alert severity="error">{errorMessage()}</Alert>}
                {!expired && (
                  <>
                    <Typography>{t('accountEmail.confirmDetails')}</Typography>
                    <Button variant="contained" onClick={() => void confirm()} disabled={busy}>
                      {t('accountEmail.confirm')}
                    </Button>
                  </>
                )}
              </>
            )}
            <Button component={LocaleLink} href="/auth/login" variant={completed ? 'contained' : 'text'}>
              {t('accountEmail.signIn')}
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
