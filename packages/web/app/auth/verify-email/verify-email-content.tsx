'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { requestAccountEmail, type AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import LocaleLink from '@/app/components/i18n/locale-link';
import { useBrowserSession } from '@/app/components/providers/session-provider';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { guardedFetch, sessionViewerKey, sessionViewerOf } from '@/app/lib/auth/session-guard';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { useLocaleRouter } from '@/app/lib/i18n/use-locale-router';

// Never carry an address, an incoming redirect or a confirmation token through login.
const returnPath = encodeURIComponent('/api/links/auth/verify-email');
const loginPath = `/auth/login?callbackUrl=${returnPath}`;

function VerificationError({ status }: Pick<AccountEmailReply, 'status'>) {
  const { t } = useTranslation('auth');
  function message() {
    switch (status) {
      case 'disabled':
        return t('accountEmail.verificationDisabled');
      case 'rate_limited':
        return t('accountEmail.rateLimited');
      case 'invalid':
      case 'expired':
        return t('accountEmail.checkAccount');
      default:
        return t('accountEmail.unavailable');
    }
  }
  return (
    <>
      <Alert severity="warning">{message()}</Alert>
      {status !== 'disabled' && (
        <Button variant="outlined" onClick={() => window.location.reload()}>
          {t('error.tryAgain')}
        </Button>
      )}
    </>
  );
}

function SignedInVerification({ bearer }: { bearer: string }) {
  const { t, i18n } = useTranslation('auth');
  const [account, setAccount] = useState<AccountEmailReply>();
  const [sending, setSending] = useState(false);
  const deliveryPending = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    // Recheck after the user follows the second link in a different tab.
    function readStatus() {
      if (deliveryPending.current) {
        return;
      }
      const request = ++revision.current;
      void requestAccountEmail(getBackendHttpUrl(), { action: 'verification-status' }, bearer, guardedFetch).then(
        (reply) => {
          if (request === revision.current) {
            setAccount((previous) =>
              previous?.status === 'sent' && reply.status === 'idle' && previous.email === reply.email
                ? previous
                : reply,
            );
          }
        },
      );
    }
    readStatus();
    window.addEventListener('focus', readStatus);
    return () => {
      ++revision.current;
      window.removeEventListener('focus', readStatus);
    };
  }, [bearer]);

  async function send(email: string) {
    if (deliveryPending.current) {
      return;
    }
    deliveryPending.current = true;
    ++revision.current;
    setSending(true);
    const reply = await requestAccountEmail(
      getBackendHttpUrl(),
      { action: 'verify-current', email, locale: i18n.language },
      bearer,
      guardedFetch,
    );
    deliveryPending.current = false;
    setAccount({ status: reply.status, email });
    setSending(false);
  }

  if (!account) {
    return <Skeleton height={96} />;
  }
  const { status, email } = account;
  const switchAccount = (
    <Button component={LocaleLink} href={`/auth/signout?callbackUrl=${returnPath}`} prefetch={false} disabled={sending}>
      {t('accountEmail.switchAccount')}
    </Button>
  );
  if (!email || (status !== 'idle' && status !== 'confirmed' && status !== 'sent')) {
    return (
      <>
        <VerificationError status={status} />
        {status !== 'disabled' && switchAccount}
      </>
    );
  }

  return (
    <>
      <Stack spacing={0.5}>
        <Typography variant="body2" color="text.secondary">
          {t('accountEmail.currentEmail')}
        </Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>{email}</Typography>
      </Stack>
      <Typography>{t('accountEmail.checkInvitationAddress')}</Typography>
      {status === 'confirmed' ? (
        <Alert severity="success" role="status">
          {t('accountEmail.confirmed')}
        </Alert>
      ) : (
        <>
          {status === 'sent' ? (
            <Alert severity="success" role="status">
              {t('accountEmail.finishVerification')}
            </Alert>
          ) : (
            <Typography>{t('accountEmail.invitation')}</Typography>
          )}
          <Button variant="contained" disabled={sending} onClick={() => void send(email)}>
            {status === 'sent' ? t('accountEmail.resend') : t('accountEmail.submit')}
          </Button>
        </>
      )}
      {switchAccount}
    </>
  );
}

export default function VerifyEmailContent() {
  const { t } = useTranslation('auth');
  const { data: session, status } = useBrowserSession();
  const router = useLocaleRouter();
  const { token, isLoading, error } = useWsAuthToken(status === 'authenticated');

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace(loginPath);
    }
  }, [router, status]);

  function accountContent() {
    if (status !== 'authenticated' || isLoading) {
      return <Skeleton height={96} />;
    }
    if (!token || error || !session) {
      return <VerificationError status="unavailable" />;
    }
    return <SignedInVerification key={sessionViewerKey(sessionViewerOf(session))} bearer={token} />;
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
              {t('accountEmail.confirm')}
            </Typography>
            {accountContent()}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
