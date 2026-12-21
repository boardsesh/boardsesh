'use client';

import React, { useId, useState } from 'react';
import { useFeatureFlag } from '@/app/components/providers/feature-flags-provider';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { referralUrl, type ReferralDeal } from '@boardsesh/shared-schema/referrals';
import { formatMoney, pendingReview } from './deal-form';
import ClaimReview from './claim-review';
import type { ReviewSelection } from './review-dialog';

export default function DealCard({
  deal,
  token,
  select,
  disabled,
}: {
  deal: ReferralDeal;
  token: string;
  select: (selection: ReviewSelection) => void;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation('referralAdmin');
  const shortLinks = useFeatureFlag('short-share-links') === true;
  const detailId = useId();
  const [expanded, setExpanded] = useState(false);
  const money = (amount: number) => formatMoney(amount, deal.currency, i18n.language);
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.language, { timeZone: 'UTC', dateStyle: 'medium' });
  const paid = deal.bonuses.reduce((sum, bonus) => sum + (bonus.status === 'paid' ? bonus.amountCents : 0), 0);
  const reserved = deal.bonuses.reduce(
    (sum, bonus) => sum + (['rejected', 'paid'].includes(bonus.status) ? 0 : bonus.amountCents),
    0,
  );
  const archived = !deal.userId;
  const approved = deal.bonuses.filter((bonus) => bonus.status === 'approved').length;

  return (
    <Paper component="article" variant="outlined" sx={{ p: { xs: 2, sm: 3 }, overflowWrap: 'anywhere' }}>
      <Stack spacing={2}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="h6" component="h2">
            {archived ? t('deal.deleted') : '@' + deal.instagram}
          </Typography>
          {!archived && (
            <Chip
              label={t(`status.${deal.status}`)}
              size="small"
              color={deal.status === 'active' ? 'success' : 'default'}
            />
          )}
          {!archived && deal.needsReview > 0 && (
            <Chip size="small" color="warning" label={t('audit.uncertain') + ' · ' + deal.needsReview} />
          )}
          {pendingReview(deal) > 0 && (
            <Chip size="small" color="warning" label={t('reviewCount') + ' · ' + pendingReview(deal)} />
          )}
          {approved > 0 && <Chip size="small" color="primary" label={t('paymentCount') + ' · ' + approved} />}
          <Button
            sx={{ ml: 'auto' }}
            aria-expanded={expanded}
            aria-controls={expanded ? detailId : undefined}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('deal.collapse') : t('deal.details')}
          </Button>
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ justifyContent: 'space-between' }}>
          <Typography variant="body2" color="text.secondary">
            {archived ? deal.id : referralUrl(deal.name, shortLinks)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {date(deal.startsAt) + ' – ' + date(deal.endsAt)}
          </Typography>
        </Stack>
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          {(['signup', 'activation', 'retention'] as const).map((target) => (
            <Box key={target}>
              <Typography color="text.secondary" variant="body2">
                {t(`target.${target}`)}
              </Typography>
              <Typography variant="h6" component="p">
                {deal.counts[target] ?? '—'}
              </Typography>
            </Box>
          ))}
        </Box>
        <Box>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('deal.spent', {
              paid: money(paid),
              reserved: money(reserved),
              budget: money(deal.budgetCents),
            })}
          </Typography>
          <LinearProgress
            variant="buffer"
            value={(100 * paid) / deal.budgetCents}
            valueBuffer={(100 * (paid + reserved)) / deal.budgetCents}
            aria-label={t('deal.budget')}
          />
        </Box>
        {expanded && (
          <Stack spacing={2} id={detailId}>
            <Divider />
            {!archived && <ClaimReview dealId={deal.id} token={token} />}
            {!archived && (
              <Typography variant="body2" color="text.secondary">
                {t('deal.accountLabel', { id: deal.userId })}
              </Typography>
            )}
            <Typography variant="subtitle1" component="h3">
              {t('deal.milestones')}
            </Typography>
            {deal.rules.map((rule) => (
              <Stack key={rule.id} direction={{ xs: 'column', sm: 'row' }} sx={{ justifyContent: 'space-between' }}>
                <Typography>{t(`target.${rule.target}`)}</Typography>
                <Typography>
                  {rule.repeats > 1
                    ? t('deal.repeatLabel', {
                        amount: money(rule.amountCents),
                        count: rule.threshold,
                        repeats: rule.repeats,
                      })
                    : t('deal.onceLabel', { amount: money(rule.amountCents), count: rule.threshold })}
                </Typography>
              </Stack>
            ))}
            <Divider />
            <Typography variant="subtitle1" component="h3">
              {t('deal.bonuses')}
            </Typography>
            {!deal.bonuses.length && <Typography color="text.secondary">{t('deal.empty')}</Typography>}
            {deal.bonuses.map((bonus) => {
              const rule = deal.rules.find((candidate) => candidate.id === bonus.ruleId);
              if (!rule) {
                return null;
              }
              const label = t('deal.label', {
                target: t(`target.${rule.target}`),
                count: rule.threshold * bonus.occurrence,
              });
              return (
                <Stack key={bonus.id} spacing={1}>
                  <Stack direction="row" sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                    <Typography>{label}</Typography>
                    <Typography sx={{ fontWeight: 700 }}>{money(bonus.amountCents)}</Typography>
                    <Chip label={t(`status.${bonus.status}`)} size="small" />
                    {(bonus.status === 'approved' || (!archived && ['pending', 'held'].includes(bonus.status))) && (
                      <Button
                        variant="outlined"
                        sx={{ ml: 'auto' }}
                        disabled={disabled}
                        onClick={() => select({ deal, bonus, label })}
                      >
                        {bonus.status === 'approved' ? t('deal.pay') : t('deal.review')}
                      </Button>
                    )}
                  </Stack>
                  {bonus.reason && (
                    <Typography variant="body2" color="text.secondary">
                      {bonus.reason}
                    </Typography>
                  )}
                  {bonus.paidAt && (
                    <Typography variant="body2" color="text.secondary">
                      {date(bonus.paidAt) + ' · ' + bonus.reference}
                    </Typography>
                  )}
                </Stack>
              );
            })}
            {!archived && ['active', 'scheduled'].includes(deal.status) && (
              <Button
                color="error"
                disabled={disabled}
                sx={{ alignSelf: 'flex-start' }}
                onClick={() => select({ deal })}
              >
                {t('deal.end')}
              </Button>
            )}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
