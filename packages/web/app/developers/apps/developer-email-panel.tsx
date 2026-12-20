'use client';

import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useSession } from 'next-auth/react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  GET_PARTNER_DEVELOPER_EMAIL_STATUS,
  REQUEST_PARTNER_DEVELOPER_EMAIL,
  type PartnerDeveloperEmailStatusResponse,
  type RequestPartnerDeveloperEmailResponse,
} from '@boardsesh/graphql/operations';
import { SUPPORT_EMAIL } from '@boardsesh/developer-docs';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { classifyConsoleError } from '@/app/lib/developer-apps/console-errors';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

/**
 * Kept visible when open registration asks for independent email proof.
 * `onVerified` runs once the address reads as proven, in this tab or another,
 * so the console loads the apps instead of offering another email.
 */
export default function DeveloperEmailPanel({ onVerified }: { onVerified: () => void }) {
  const { t } = useTranslation('developers');
  const { token } = useWsAuthToken();
  const { data: session } = useSession();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  /** The message for a request that did not send, or null. */
  const [failure, setFailure] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ['partnerDeveloperEmailStatus', session?.user?.id],
    queryFn: () =>
      createGraphQLHttpClient(token).request<PartnerDeveloperEmailStatusResponse>(GET_PARTNER_DEVELOPER_EMAIL_STATUS),
    enabled: Boolean(token),
    retry: false,
  });
  const verified = status.data?.partnerDeveloperEmailStatus.verified === true;

  useEffect(() => {
    if (verified) {
      onVerified();
    }
  }, [verified, onVerified]);

  const request = async () => {
    setSending(true);
    // Each answer replaces the last: a refusal never sits beside an earlier success.
    setSent(false);
    setFailure(null);
    try {
      const { requestPartnerDeveloperEmail: emailOnItsWay } = await createGraphQLHttpClient(
        token,
      ).request<RequestPartnerDeveloperEmailResponse>(REQUEST_PARTNER_DEVELOPER_EMAIL);
      // False: the address was already proven (another tab confirmed it), so nothing was sent.
      if (emailOnItsWay) {
        setSent(true);
      } else {
        await status.refetch();
      }
    } catch (error) {
      const problem = classifyConsoleError(error);
      if (problem.kind === 'registration-paused') {
        setFailure(t('emailVerification.registrationPaused'));
      } else if (problem.kind === 'email-proof-paused') {
        setFailure(t('emailVerification.paused'));
      } else if (problem.kind === 'email-inbox-limit') {
        setFailure(t('emailVerification.inboxLimit', { email: SUPPORT_EMAIL }));
      } else if (problem.kind === 'email-proof-unavailable') {
        setFailure(t('emailVerification.unavailable', { email: SUPPORT_EMAIL }));
      } else if (problem.kind === 'banned') {
        setFailure(t('states.banned.body', { email: SUPPORT_EMAIL }));
      } else {
        setFailure(t('emailVerification.failed'));
      }
    } finally {
      setSending(false);
    }
  };

  if (verified) {
    return (
      <Stack spacing={2}>
        <Typography variant="h2">{t('emailVerification.title')}</Typography>
        <Alert severity="success">{t('emailVerification.alreadyVerified')}</Alert>
      </Stack>
    );
  }

  return (
    <Stack spacing={2}>
      <Typography variant="h2">{t('emailVerification.title')}</Typography>
      <Typography>
        {t('emailVerification.description', { email: status.data?.partnerDeveloperEmailStatus.email ?? '' })}
      </Typography>
      {sent ? (
        <Alert severity="success">
          <Typography variant="body2">{t('emailVerification.sent')}</Typography>
          <Typography variant="body2">{t('emailVerification.sentHelp', { email: SUPPORT_EMAIL })}</Typography>
        </Alert>
      ) : null}
      {failure ? <Alert severity="error">{failure}</Alert> : null}
      <Button variant="contained" onClick={() => void request()} disabled={sending || !token}>
        {sending ? t('emailVerification.sending') : t('emailVerification.send')}
      </Button>
    </Stack>
  );
}
