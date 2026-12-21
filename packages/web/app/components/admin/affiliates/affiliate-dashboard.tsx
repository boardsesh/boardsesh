'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useBrowserSession } from '@/app/components/providers/session-provider';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ADMIN_REFERRAL_DEALS, type ReferralDeal } from '@boardsesh/shared-schema/referrals';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { themeTokens } from '@/app/theme/theme-config';
import { pendingReview } from './deal-form';
import DealEditor from './deal-editor';
import DealCard from './deal-card';
import InvitePoints from './invite-points';
import ReviewDialog, { type ReviewSelection } from './review-dialog';

export default function AffiliateDashboard({ adminId }: { adminId: string }) {
  const { data: session } = useBrowserSession();
  const { token, isLoading } = useWsAuthToken();
  const { t } = useTranslation('referralAdmin');
  if (isLoading) {
    return <LinearProgress />;
  }
  if (!token || session?.user.id !== adminId) {
    return <Alert severity="warning">{t('loadFailed')}</Alert>;
  }
  return <DealList key={session.authSessionId ?? adminId} token={token} adminId={adminId} />;
}

function DealList({ token, adminId }: { token: string; adminId: string }) {
  const { t } = useTranslation('referralAdmin');
  const [filter, setFilter] = useState('');
  const [reviewOnly, setReviewOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState<ReviewSelection | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    data: deals,
    isError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['admin-referral-deals', adminId],
    queryFn: async () => {
      const result = await createGraphQLHttpClient(token).request<{ adminReferralDeals: ReferralDeal[] }>(
        ADMIN_REFERRAL_DEALS,
      );
      return result.adminReferralDeals;
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  function afterSave() {
    setSaved(true);
    setReview(null);
    if (creating) {
      setFilter('');
      setReviewOnly(false);
      setCreating(false);
    }
    void refetch();
  }

  const search = filter.trim().toLowerCase().replace(/^@/, '');
  const visible = deals?.filter(
    (deal) =>
      (!search || (deal.userId && [deal.instagram, deal.name].some((name) => name.toLowerCase().includes(search)))) &&
      (!reviewOnly ||
        (deal.userId && deal.needsReview > 0) ||
        pendingReview(deal) > 0 ||
        deal.bonuses.some((bonus) => bonus.status === 'approved')),
  );
  const totals = [
    { label: t('activeCount'), count: deals?.filter((deal) => deal.userId && deal.status === 'active').length },
    { label: t('reviewCount'), count: deals?.reduce((sum, deal) => sum + pendingReview(deal), 0) },
    {
      label: t('paymentCount'),
      count: deals?.flatMap((deal) => deal.bonuses).filter((bonus) => bonus.status === 'approved').length,
    },
  ];

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
        <Button disabled={isFetching} onClick={() => void refetch()}>
          {t('refresh')}
        </Button>
        <Button
          variant="contained"
          onClick={() => {
            setCreating(true);
            setSaved(false);
          }}
        >
          {t('new')}
        </Button>
      </Stack>
      {saved && (
        <Alert severity="success" onClose={() => setSaved(false)}>
          {t('saved')}
        </Alert>
      )}
      {isFetching && <LinearProgress />}
      {isError && <Alert severity="error">{t('loadFailed')}</Alert>}
      {deals && !isError && (
        <>
          <Paper variant="outlined" sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            {totals.map(({ label, count }) => (
              <Box key={label} sx={{ p: { xs: 1.5, sm: 3 }, overflowWrap: 'anywhere' }}>
                <Typography variant="h4" component="p" sx={{ fontWeight: 700, color: themeTokens.colors.primary }}>
                  {count}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {label}
                </Typography>
              </Box>
            ))}
          </Paper>
          {deals.length ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
              <TextField
                label={t('filter')}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                size="small"
                sx={{ flex: 1 }}
              />
              <FormControlLabel
                control={<Checkbox checked={reviewOnly} onChange={(_, checked) => setReviewOnly(checked)} />}
                label={t('showReview')}
              />
            </Stack>
          ) : (
            <Alert severity="info">{t('empty')}</Alert>
          )}
          {!!deals.length && !visible?.length && <Typography>{t('noMatches')}</Typography>}
          {visible?.map((deal) => (
            <DealCard
              token={token}
              key={deal.id}
              deal={deal}
              disabled={isFetching}
              select={(selection) => {
                setSaved(false);
                setReview(selection);
              }}
            />
          ))}
        </>
      )}
      <InvitePoints token={token} />
      {creating && <DealEditor token={token} close={() => setCreating(false)} saved={afterSave} />}
      {review && <ReviewDialog token={token} selection={review} close={() => setReview(null)} saved={afterSave} />}
    </Stack>
  );
}
