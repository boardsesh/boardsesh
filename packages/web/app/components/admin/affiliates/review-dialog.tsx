'use client';

import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import {
  END_REFERRAL_DEAL,
  REVIEW_REFERRAL_BONUS,
  type ReferralBonus,
  type ReferralDeal,
  type ReferralReviewInput,
} from '@boardsesh/shared-schema/referrals';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { formatMoney, todayUtc } from './deal-form';

export type ReviewSelection =
  | { deal: ReferralDeal; bonus?: undefined; label?: undefined }
  | { deal: ReferralDeal; bonus: ReferralBonus; label: string };

interface ReviewProps {
  token: string;
  selection: ReviewSelection;
  close: () => void;
  saved: () => void;
}

export default function ReviewDialog({ token, selection: { deal, bonus, label }, close, saved }: ReviewProps) {
  const { t, i18n } = useTranslation('referralAdmin');
  const [status, setStatus] = useState<ReferralReviewInput['status']>(
    bonus?.status === 'approved' ? 'paid' : 'approved',
  );
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState(todayUtc);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const titleId = useId();
  const savingPayment = status === 'paid';
  const needsReason = status === 'held' || status === 'rejected';
  const allowed =
    !pending &&
    (!needsReason || reason.trim()) &&
    (!savingPayment || (reference.trim() && paidAt && paidAt >= deal.startsAt.slice(0, 10) && paidAt <= todayUtc()));
  const reviewTitle = savingPayment ? t('deal.pay') : t('deal.review');
  const title = bonus ? reviewTitle : t('deal.end');
  const actions = {
    approved: t('deal.approve'),
    held: t('deal.hold'),
    rejected: t('deal.reject'),
    paid: t('deal.pay'),
  };

  async function save() {
    if (!allowed) {
      return;
    }
    setPending(true);
    setFailed(false);
    try {
      const client = createGraphQLHttpClient(token);
      let completed: boolean;
      if (bonus) {
        const input: ReferralReviewInput = {
          bonusId: bonus.id,
          status,
          ...(savingPayment && { reference: reference.trim(), paidAt }),
          ...(needsReason && { reason: reason.trim() }),
        };
        const result = await client.request<{ reviewReferralBonus: boolean }>(REVIEW_REFERRAL_BONUS, { input });
        completed = result.reviewReferralBonus;
      } else {
        const result = await client.request<{ endReferralDeal: boolean }>(END_REFERRAL_DEAL, { id: deal.id });
        completed = result.endReferralDeal;
      }
      if (completed) {
        saved();
        return;
      }
      setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open maxWidth="xs" fullWidth aria-labelledby={titleId} onClose={() => !pending && close()}>
      <DialogTitle id={titleId}>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="p">
            {deal.userId ? '@' + deal.instagram : t('deal.deleted')}
          </Typography>
          <Typography color="text.secondary" variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {deal.userId ? t('deal.accountLabel', { id: deal.userId }) : deal.id}
          </Typography>
          {bonus ? (
            <>
              <Typography variant="h6" component="p">
                {label + ' · ' + formatMoney(bonus.amountCents, deal.currency, i18n.language)}
              </Typography>
              {savingPayment ? (
                <>
                  <Alert severity="info">{t('deal.paymentHint')}</Alert>
                  <TextField
                    label={t('deal.reference')}
                    value={reference}
                    autoComplete="off"
                    required
                    disabled={pending}
                    onChange={(event) => setReference(event.target.value)}
                    slotProps={{ htmlInput: { maxLength: 128 } }}
                  />
                  <TextField
                    label={t('deal.date')}
                    type="date"
                    value={paidAt}
                    required
                    disabled={pending}
                    onChange={(event) => setPaidAt(event.target.value)}
                    slotProps={{
                      inputLabel: { shrink: true },
                      htmlInput: { min: deal.startsAt.slice(0, 10), max: todayUtc() },
                    }}
                  />
                </>
              ) : (
                <>
                  <TextField
                    select
                    label={t('deal.review')}
                    value={status}
                    disabled={pending}
                    onChange={(event) => setStatus(event.target.value as ReferralReviewInput['status'])}
                  >
                    {(['approved', 'held', 'rejected'] as const).map((action) => (
                      <MenuItem key={action} value={action}>
                        {actions[action]}
                      </MenuItem>
                    ))}
                  </TextField>
                  {needsReason ? (
                    <TextField
                      label={t('deal.reason')}
                      value={reason}
                      multiline
                      minRows={2}
                      required
                      disabled={pending}
                      onChange={(event) => setReason(event.target.value)}
                      slotProps={{ htmlInput: { maxLength: 500 } }}
                      helperText={t('deal.reasonHint')}
                    />
                  ) : (
                    <Alert severity="info">{t('deal.external')}</Alert>
                  )}
                </>
              )}
            </>
          ) : (
            <Alert severity="warning">{t('deal.endHint')}</Alert>
          )}
          {failed && <Alert severity="error">{t('saveFailed')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={pending}>
          {t('cancel')}
        </Button>
        <Button
          color={!bonus || status === 'rejected' ? 'error' : 'primary'}
          variant="contained"
          disabled={!allowed || failed}
          onClick={() => void save()}
        >
          {bonus ? actions[status] : t('deal.end')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
