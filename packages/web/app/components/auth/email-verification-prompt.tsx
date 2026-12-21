'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { requestAccountEmail, type AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { ChangeEmailForm } from './change-email-form';

type SignInResult = { error?: string | null; url?: string | null };

type Challenge = { email: string; delivery: AccountEmailReply['status'] | 'sending'; legacy?: boolean };

async function requestLink(email: string, locale: string): Promise<Challenge> {
  const reply = await requestAccountEmail(getBackendHttpUrl(), { action: 'resend', email, locale });
  if (reply.status !== 'disabled') {
    return { email, delivery: reply.status };
  }
  // The prior verification-only rollout has a separate issuer and cannot change addresses.
  try {
    const response = await fetch('/api/auth/resend-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': locale },
      body: JSON.stringify({ email }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      return { email, delivery: 'sent', legacy: true };
    }
    if (response.status === 429) {
      return { email, delivery: 'rate_limited', legacy: true };
    }
  } catch {
    // Keep the address available for manual retry.
  }
  return { email, delivery: 'unavailable', legacy: true };
}

function requiresVerification(result?: SignInResult): boolean {
  if (result?.error === 'EmailNotVerified') {
    return true;
  }
  if (!result?.url) {
    return false;
  }
  try {
    const url = new URL(result.url, window.location.origin);
    return url.pathname === '/auth/verify-request' && url.searchParams.get('error') === 'EmailNotVerified';
  } catch {
    return false;
  }
}

/** Keep callback URLs intact and credentials out of the URL, including in partner and modal flows. */
export function useEmailVerification() {
  const { i18n } = useTranslation('auth');
  const [challenge, setChallenge] = useState<Challenge | null>(null);

  function resend(email: string, legacy?: boolean) {
    const pending = { email, delivery: 'sending', legacy } as const;
    setChallenge(pending);
    // Start once per sign-in intent, never from a mount effect.
    void requestLink(email, i18n.language).then((result) =>
      setChallenge((current) => {
        if (current !== pending) {
          return current;
        }
        return legacy && result.delivery !== 'sent' ? { ...result, legacy: true } : result;
      }),
    );
  }

  function intercept(result: SignInResult | undefined, email: string) {
    if (!requiresVerification(result)) {
      return false;
    }
    resend(email);
    return true;
  }
  function registered(email: string, registration: { emailSent?: boolean; canCorrectEmail?: boolean }) {
    setChallenge({
      email,
      delivery: registration.emailSent === false ? 'unavailable' : 'sent',
      legacy: registration.canCorrectEmail !== true,
    });
  }
  function clear() {
    setChallenge(null);
  }

  const prompt = (back?: (address: string) => void) =>
    challenge && (
      <EmailVerificationPrompt
        challenge={challenge}
        onResend={() => resend(challenge.email, challenge.legacy)}
        onBack={(address) => {
          clear();
          back?.(address);
        }}
      />
    );
  return { intercept, registered, clear, prompt };
}

function EmailVerificationPrompt({
  challenge: { email, delivery, legacy },
  onResend,
  onBack,
}: {
  challenge: Challenge;
  onResend: () => void;
  onBack: (address: string) => void;
}) {
  const { t } = useTranslation('auth');
  const [editing, setEditing] = useState(false);
  const [replacement, setReplacement] = useState<string>();
  const [paused, setPaused] = useState(false);
  const sending = delivery === 'sending';
  if (editing) {
    return (
      <ChangeEmailForm
        email={email}
        pendingEmail={replacement}
        onUnavailable={(status) => {
          if (status === 'disabled') {
            setPaused(true);
            setEditing(false);
          }
        }}
        onCancel={() => setEditing(false)}
        onSent={(target) => {
          setReplacement(target);
          setEditing(false);
        }}
      />
    );
  }
  return (
    <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
      <Typography component="h1" variant="h4">
        {t('accountEmail.checkInbox')}
      </Typography>
      <Typography>{t('accountEmail.verifyToContinue', { email: replacement ?? email })}</Typography>
      {replacement || delivery === 'sent' ? (
        <Alert role="status" severity="success">
          {t('accountEmail.sent', { email: replacement ?? email })}
        </Alert>
      ) : (
        !sending && (
          <Alert severity="error">
            {delivery === 'rate_limited' ? t('accountEmail.rateLimited') : t('verifyRequest.toasts.failed')}
          </Alert>
        )
      )}
      <Typography color="text.secondary" variant="body2">
        {t('accountEmail.afterConfirm')}
      </Typography>
      <Button variant="contained" onClick={() => onBack(replacement ?? email)}>
        {t('accountEmail.signIn')}
      </Button>
      {paused && <Typography>{t('accountEmail.changesUnavailable')}</Typography>}
      {(!paused || !replacement) && (
        <Button variant="outlined" disabled={sending} onClick={replacement ? () => setEditing(true) : onResend}>
          {t('accountEmail.resend')}
        </Button>
      )}
      {!legacy && !paused && (
        <Button disabled={sending} onClick={() => setEditing(true)}>
          {t('accountEmail.useDifferent')}
        </Button>
      )}
    </Stack>
  );
}
