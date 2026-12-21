'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Divider from '@mui/material/Divider';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { requestAccountEmail, type AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { guardedFetch } from '@/app/lib/auth/session-guard';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { ChangeEmailForm } from '@/app/components/auth/change-email-form';
import LocaleLink from '@/app/components/i18n/locale-link';

type EmailSectionProps = {
  hasPassword: boolean;
  supportOnly?: boolean;
  onResetRequired?: (required?: boolean) => void;
};

export default function AccountEmailSection(props: EmailSectionProps) {
  const { token } = useWsAuthToken();
  return token ? <AccountEmailSettings bearer={token} {...props} /> : null;
}

function AccountEmailSettings({
  bearer,
  hasPassword,
  supportOnly,
  onResetRequired,
}: EmailSectionProps & { bearer: string }) {
  const { t } = useTranslation('auth');
  const [account, setAccount] = useState<AccountEmailReply>();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    if (editing || cancelling) {
      return;
    }
    // Re-read on return from the confirmation link. Ignore stale reads after a mutation.
    function readStatus() {
      const request = ++revision.current;
      void requestAccountEmail(getBackendHttpUrl(), { action: 'status' }, bearer, guardedFetch).then((reply) => {
        if (request === revision.current) {
          setAccount(reply);
          onResetRequired?.(
            reply.email || reply.status === 'disabled' ? reply.requiresPasswordReset === true : undefined,
          );
          setSentTo((current) => (reply.pendingEmail === current ? current : ''));
        }
      });
    }
    readStatus();
    window.addEventListener('focus', readStatus);
    return () => {
      ++revision.current;
      window.removeEventListener('focus', readStatus);
      onResetRequired?.();
    };
  }, [bearer, hasPassword, editing, cancelling, onResetRequired]);

  if (!account || account.status === 'disabled') {
    return null;
  }

  const { email, pendingEmail } = account;
  const passwordAvailable = !account.requiresPasswordReset && (account.hasPassword ?? hasPassword);

  async function cancel() {
    setError('');
    setSentTo('');
    setCancelled(false);
    setCancelling(true);
    const result = await requestAccountEmail(getBackendHttpUrl(), { action: 'cancel' }, bearer, guardedFetch);
    if (result.status === 'cancelled') {
      setAccount({ status: 'idle', email });
      setCancelled(true);
    } else {
      setError(result.status === 'rate_limited' ? t('accountEmail.rateLimited') : t('accountEmail.unavailable'));
    }
    setCancelling(false);
  }

  function edit() {
    setError('');
    setSentTo('');
    setCancelled(false);
    setEditing(true);
  }

  return (
    <>
      <Card>
        <CardContent>
          <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
            <Typography component="h2" variant="h5">
              {account.requiresPasswordReset ? t('accountEmail.currentEmail') : t('accountEmail.title')}
            </Typography>
            {!email ? (
              <Alert severity="warning">{t('accountEmail.unavailable')}</Alert>
            ) : (
              <>
                <Stack spacing={0.5}>
                  {!account.requiresPasswordReset && (
                    <Typography variant="body2" color="text.secondary">
                      {t('accountEmail.currentEmail')}
                    </Typography>
                  )}
                  <Typography>{email}</Typography>
                </Stack>
                {error && <Alert severity="error">{error}</Alert>}
                {cancelled && !pendingEmail && (
                  <Alert role="status" severity="success">
                    {t('accountEmail.cancelled')}
                  </Alert>
                )}
                {account.requiresPasswordReset && (
                  <>
                    <Typography>{t('accountEmail.resetRequired')}</Typography>
                    <Button variant="outlined" component={LocaleLink} href="/auth/forgot-password">
                      {t('forgotPassword.heading')}
                    </Button>
                  </>
                )}
                {!passwordAvailable && !account.requiresPasswordReset && !supportOnly && (
                  <>
                    <Typography variant="body2">{t('accountEmail.passwordRequired')}</Typography>
                    <Button variant="outlined" href="#password">
                      {t('accountEmail.setPassword')}
                    </Button>
                    <Button href="mailto:support@boardsesh.com">{t('accountEmail.support')}</Button>
                  </>
                )}
                {passwordAvailable && editing && (
                  <ChangeEmailForm
                    email={email}
                    bearer={bearer}
                    pendingEmail={pendingEmail}
                    onCancel={() => setEditing(false)}
                    onUnavailable={(status) => {
                      // Delivery can fail after the change was saved. Exiting
                      // edit mode re-reads the actual recipient and actions.
                      setError(status === 'unavailable' ? t('accountEmail.unavailable') : '');
                      setAccount(undefined);
                      setEditing(false);
                    }}
                    onSent={(target) => {
                      setAccount({ ...account, status: 'pending', pendingEmail: target });
                      setSentTo(target);
                      setEditing(false);
                    }}
                  />
                )}
                {passwordAvailable && !editing && pendingEmail && (
                  <>
                    <Alert severity="info" role="status">
                      {sentTo === pendingEmail
                        ? t('accountEmail.sent', { email: sentTo })
                        : t('accountEmail.pending', { email: pendingEmail })}
                    </Alert>
                    {account.canResend !== false && (
                      <Button variant="outlined" disabled={cancelling} onClick={edit}>
                        {t('accountEmail.resend')}
                      </Button>
                    )}
                    <Button disabled={cancelling} onClick={() => void cancel()}>
                      {t('accountEmail.cancelChange')}
                    </Button>
                  </>
                )}
                {passwordAvailable && !editing && !pendingEmail && (
                  <Button variant="outlined" onClick={edit}>
                    {t('accountEmail.title')}
                  </Button>
                )}
              </>
            )}
          </Stack>
        </CardContent>
      </Card>
      <Divider sx={{ my: 2 }} />
    </>
  );
}
