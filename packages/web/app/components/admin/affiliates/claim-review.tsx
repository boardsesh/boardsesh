'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import {
  ADMIN_REFERRAL_CLAIMS,
  SET_REFERRAL_EXCLUSION,
  type AdminReferralClaim,
} from '@boardsesh/shared-schema/referrals';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

export default function ClaimReview({ token, dealId }: { token: string; dealId: string }) {
  const { t, i18n } = useTranslation('referralAdmin');
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<AdminReferralClaim | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(20);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const client = useQueryClient();
  const {
    data: claims,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['admin-referral-claims', dealId],
    queryFn: async () => {
      const result = await createGraphQLHttpClient(token).request<{ adminReferralClaims: AdminReferralClaim[] }>(
        ADMIN_REFERRAL_CLAIMS,
        { dealId },
      );
      return result.adminReferralClaims;
    },
    enabled: open,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const date = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const matches = claims
    ?.filter((item) => item.userId.includes(query.trim()))
    .sort((a, b) => Number(b.needsReview) - Number(a.needsReview));
  function choose(item: AdminReferralClaim | null) {
    setSelection(item);
    setReason('');
    setFailed(false);
  }

  async function change() {
    if (!selection || !reason.trim() || pending) {
      return;
    }
    setPending(true);
    setFailed(false);
    try {
      const result = await createGraphQLHttpClient(token).request<{ setReferralExclusion: boolean }>(
        SET_REFERRAL_EXCLUSION,
        {
          dealId,
          userId: selection.userId,
          excluded: !selection.excluded,
          reason: reason.trim(),
        },
      );
      if (!result.setReferralExclusion) {
        setFailed(true);
      } else {
        choose(null);
      }
      await Promise.all([refetch(), client.invalidateQueries({ queryKey: ['admin-referral-deals'] })]);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <Stack spacing={2}>
      <Button
        sx={{ alignSelf: 'flex-start' }}
        variant="outlined"
        aria-expanded={open}
        disabled={pending}
        onClick={() => {
          choose(null);
          setOpen(!open);
        }}
      >
        {open ? t('audit.hide') : t('audit.show')}
      </Button>
      {open && (
        <>
          {isFetching && <LinearProgress />}
          {isError && (
            <Alert severity="error" action={<Button onClick={() => void refetch()}>{t('refresh')}</Button>}>
              {t('loadFailed')}
            </Alert>
          )}
          <TextField
            label={t('audit.filter')}
            size="small"
            value={query}
            disabled={pending}
            onChange={(event) => {
              choose(null);
              setLimit(20);
              setQuery(event.target.value);
            }}
          />
          {matches?.length === 0 && <Typography>{t('audit.empty')}</Typography>}
          {matches?.slice(0, limit).map((item) => (
            <Stack key={item.userId} spacing={1} sx={{ borderLeft: 2, borderColor: 'divider', pl: 2 }}>
              <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                <Typography variant="body2">{t('deal.accountLabel', { id: item.userId })}</Typography>
                {item.needsReview && <Chip size="small" color="warning" label={t('audit.uncertain')} />}
                {item.excluded && <Chip size="small" label={t('audit.excluded')} />}
                {selection?.userId !== item.userId && (
                  <Button
                    size="small"
                    sx={{ ml: 'auto' }}
                    disabled={pending || isFetching}
                    onClick={() => choose(item)}
                  >
                    {item.excluded ? t('audit.restore') : t('audit.exclude')}
                  </Button>
                )}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {t('audit.dates', {
                  signup: date(item.signedUpAt),
                  activation: date(item.activatedAt),
                  retention: date(item.retainedAt),
                })}
              </Typography>
              {selection?.userId === item.userId && (
                <>
                  <TextField
                    required
                    label={t('audit.reason')}
                    size="small"
                    value={reason}
                    disabled={pending}
                    slotProps={{ htmlInput: { maxLength: 500 } }}
                    onChange={(event) => setReason(event.target.value)}
                  />
                  {failed && <Alert severity="error">{t('saveFailed')}</Alert>}
                  <Stack direction="row" spacing={1}>
                    <Button onClick={() => choose(null)} disabled={pending}>
                      {t('cancel')}
                    </Button>
                    <Button
                      variant="outlined"
                      color={selection.excluded ? 'primary' : 'error'}
                      disabled={
                        !reason.trim() || pending || isFetching || failed || item.excluded !== selection.excluded
                      }
                      onClick={() => void change()}
                    >
                      {selection.excluded ? t('audit.restore') : t('audit.exclude')}
                    </Button>
                  </Stack>
                </>
              )}
            </Stack>
          ))}
          {matches && matches.length > limit && <Button onClick={() => setLimit(limit + 20)}>{t('audit.more')}</Button>}
        </>
      )}
    </Stack>
  );
}
