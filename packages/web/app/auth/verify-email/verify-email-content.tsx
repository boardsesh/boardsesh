'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import { requestAccountEmail, type AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import { ChangeEmailForm } from '@/app/components/auth/change-email-form';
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
  const [editing, setEditing] = useState(false);
  const [changeError, setChangeError] = useState(false);
  const [sending, setSending] = useState(false);
  const deliveryPending = useRef(false);
  const revision = useRef(0);

  // Recheck after the user follows the second link in a different tab.
  const readStatus = useCallback(() => {
    if (deliveryPending.current) {
      return;
    }
    const request = ++revision.current;
    void requestAccountEmail(getBackendHttpUrl(), { action: 'verification-status' }, bearer, guardedFetch).then(
      (reply) => {
        if (request === revision.current) {
          setAccount((previous) => {
            const sameDelivery =
              previous?.status === 'sent' &&
              reply.status === 'idle' &&
              previous.email === reply.email &&
              previous.pendingEmail === reply.pendingEmail;
            return sameDelivery ? { ...reply, status: 'sent' } : reply;
          });
        }
      },
    );
  }, [bearer]);

  useEffect(() => {
    // Leave the form intact while editing. On return, re-read the actual
    // pending address even if SMTP failed after the request was saved.
    if (editing) {
      return;
    }
    readStatus();
    window.addEventListener('focus', readStatus);
    return () => {
      ++revision.current;
      window.removeEventListener('focus', readStatus);
    };
  }, [readStatus, editing]);

  async function update(action: 'cancel' | 'verify-current') {
    if (deliveryPending.current || !account?.email) {
      return;
    }
    deliveryPending.current = true;
    ++revision.current;
    setSending(true);
    setChangeError(false);
    const reply = await requestAccountEmail(
      getBackendHttpUrl(),
      action === 'cancel' ? { action } : { action, email: account.email, locale: i18n.language },
      bearer,
      guardedFetch,
    );
    deliveryPending.current = false;
    if (reply.status === 'cancelled') {
      // Confirmation in another tab may have won the race with cancellation.
      setAccount(undefined);
      readStatus();
    } else {
      setAccount({ ...account, status: reply.status });
    }
    setSending(false);
  }

  if (!account) {
    return <Skeleton height={96} />;
  }
  const { status, email, pendingEmail } = account;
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

  const canChange = status !== 'confirmed' && account.hasPassword === true && !account.requiresPasswordReset;
  function edit() {
    setChangeError(false);
    setEditing(true);
  }

  const actions = () => {
    if (status === 'confirmed') {
      return (
        <Alert severity="success" role="status">
          {t('accountEmail.confirmed')}
        </Alert>
      );
    }
    if (editing && canChange) {
      return (
        <ChangeEmailForm
          unverified
          email={email}
          bearer={bearer}
          pendingEmail={pendingEmail}
          onCancel={() => setEditing(false)}
          onUnavailable={() => {
            setChangeError(true);
            setAccount(undefined);
            setEditing(false);
          }}
          onSent={(target) => {
            setAccount({ ...account, status: 'sent', pendingEmail: normalizeAccountEmail(target) });
            setEditing(false);
          }}
        />
      );
    }
    if (pendingEmail) {
      return (
        <>
          <Alert severity="info" role="status" sx={{ overflowWrap: 'anywhere' }}>
            {status === 'sent'
              ? t('accountEmail.sent', { email: pendingEmail })
              : t('accountEmail.pending', { email: pendingEmail })}
          </Alert>
          {status === 'sent' && <Typography>{t('accountEmail.finishVerification')}</Typography>}
          <Typography>{t('accountEmail.keepCurrent')}</Typography>
          {canChange && (
            <Button variant="outlined" disabled={sending} onClick={edit}>
              {t('accountEmail.resend')}
            </Button>
          )}
          <Button disabled={sending} onClick={() => void update('cancel')}>
            {t('accountEmail.cancelChange')}
          </Button>
        </>
      );
    }
    return (
      <>
        {status === 'sent' ? (
          <Alert severity="success" role="status">
            {t('accountEmail.finishVerification')}
          </Alert>
        ) : (
          <Typography>{t('accountEmail.invitation')}</Typography>
        )}
        <Button variant="contained" disabled={sending} onClick={() => void update('verify-current')}>
          {status === 'sent' ? t('accountEmail.resend') : t('accountEmail.submit')}
        </Button>
        {canChange && (
          <Button variant="outlined" disabled={sending} onClick={edit}>
            {t('accountEmail.useDifferent')}
          </Button>
        )}
      </>
    );
  };

  return (
    <>
      <Stack spacing={0.5}>
        <Typography variant="body2" color="text.secondary">
          {t('accountEmail.currentEmail')}
        </Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>{email}</Typography>
      </Stack>
      {!editing && <Typography>{t('accountEmail.checkInvitationAddress')}</Typography>}
      {changeError && status !== 'confirmed' && <Alert severity="error">{t('accountEmail.unavailable')}</Alert>}
      {actions()}
      {!editing && switchAccount}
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
