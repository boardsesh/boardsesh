'use client';

import React, { useId, useState } from 'react';
import { useFeatureFlag } from '@/app/components/providers/feature-flags-provider';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import {
  ADMIN_REFERRAL_ACCOUNTS,
  CREATE_REFERRAL_DEAL,
  referralUrl,
  type ReferralAccount,
  type ReferralDealInput,
  type ReferralTarget,
} from '@boardsesh/shared-schema/referrals';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { calculateDeal, emptyRule, formatMoney, todayUtc, type RuleDraft } from './deal-form';

interface DealEditorProps {
  token: string;
  close: () => void;
  saved: () => void;
}

export function AccountLookup({ token, choose }: { token: string; choose: (user: ReferralAccount) => void }) {
  const { t } = useTranslation('referralAdmin');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [issue, setIssue] = useState('');

  async function lookup(event: React.FormEvent) {
    event.preventDefault();
    if (!query.trim() || loading) {
      return;
    }
    setIssue('');
    setLoading(true);
    try {
      const { adminReferralAccounts: accounts } = await createGraphQLHttpClient(token).request<{
        adminReferralAccounts: ReferralAccount[];
      }>(ADMIN_REFERRAL_ACCOUNTS, { query: query.trim() });
      if (accounts.length === 1) {
        choose(accounts[0]);
      } else {
        setIssue(accounts.length === 0 ? t('deal.unknown') : t('deal.ambiguous'));
      }
    } catch {
      setIssue(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Stack spacing={2} component="form" onSubmit={lookup}>
      <TextField
        autoComplete="off"
        required
        fullWidth
        label={t('deal.account')}
        value={query}
        disabled={loading}
        onChange={(event) => setQuery(event.target.value)}
      />
      {issue && <Alert severity="warning">{issue}</Alert>}
      <Button type="submit" variant="contained" disabled={loading || !query.trim()}>
        {t('search')}
      </Button>
    </Stack>
  );
}

function MilestoneRow({
  position,
  rule,
  change,
  remove,
}: {
  position: number;
  rule: RuleDraft;
  change: (changes: Partial<RuleDraft>) => void;
  remove?: () => void;
}) {
  const { t } = useTranslation('referralAdmin');
  return (
    <Box
      sx={{
        display: 'grid',
        gap: 1.5,
        alignItems: 'center',
        gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', sm: '1.4fr 1fr 1fr 1fr auto' },
      }}
    >
      <TextField
        select
        label={t('deal.target')}
        value={rule.target}
        size="small"
        onChange={(event) => change({ target: event.target.value as ReferralTarget })}
      >
        {(['signup', 'activation', 'retention'] as const).map((target) => (
          <MenuItem key={target} value={target}>
            {t(`target.${target}`)}
          </MenuItem>
        ))}
      </TextField>
      {(['threshold', 'amount', 'repeats'] as const).map((field) => (
        <TextField
          key={field}
          size="small"
          required
          label={t(`deal.${field}`)}
          value={rule[field]}
          slotProps={{ htmlInput: { inputMode: field === 'amount' ? 'decimal' : 'numeric', maxLength: 12 } }}
          onChange={(event) => change({ [field]: event.target.value })}
        />
      ))}
      <IconButton
        aria-label={t('deal.remove', { number: position + 1 })}
        disabled={!remove}
        onClick={remove}
        sx={{ justifySelf: 'end' }}
      >
        <DeleteOutline />
      </IconButton>
    </Box>
  );
}

export default function DealEditor({ token, close, saved }: DealEditorProps) {
  const { t, i18n } = useTranslation('referralAdmin');
  const shortLinks = useFeatureFlag('short-share-links') === true;
  const titleId = useId();
  const [account, setAccount] = useState<ReferralAccount | null>(null);
  const [instagram, setInstagram] = useState('');
  const [shortName, setShortName] = useState('');
  const [applePageId, setApplePageId] = useState('');
  const [startsAt, setStartsAt] = useState(todayUtc);
  const [currency, setCurrency] = useState('USD');
  const [budget, setBudget] = useState('');
  const [drafts, setDrafts] = useState<RuleDraft[]>([emptyRule()]);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { rules, totalCents, budgetCents, valid, balanced } = calculateDeal(budget, drafts);
  const currencyValid = /^[A-Z]{3}$/.test(currency);
  const money = (cents: number) => (currencyValid ? formatMoney(cents, currency, i18n.language) : '—');
  const validHandle =
    /^@?(?!.*\.\.)(?!\.)[a-zA-Z0-9._]{1,30}$/.test(instagram.trim()) && !instagram.trim().endsWith('.');
  const validName = !shortName || /^[a-z0-9]{1,6}$/i.test(shortName.trim());
  const validApplePage = !applePageId.trim() || /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(applePageId.trim());
  const ready =
    !pending &&
    confirmed &&
    balanced &&
    startsAt >= todayUtc() &&
    currencyValid &&
    validHandle &&
    validName &&
    validApplePage;

  async function create() {
    if (!account || !ready) {
      return;
    }
    setPending(true);
    setFailed(false);
    const input: ReferralDealInput = {
      userId: account.userId,
      instagram: instagram.trim().replace(/^@/, ''),
      shortName: shortName.trim() || null,
      applePageId: applePageId.trim() || null,
      startsAt,
      currency,
      budgetCents,
      rules,
    };
    try {
      const result = await createGraphQLHttpClient(token).request<{ createReferralDeal: string }>(
        CREATE_REFERRAL_DEAL,
        { input },
      );
      if (result.createReferralDeal) {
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
    <Dialog
      open
      aria-labelledby={titleId}
      fullWidth
      maxWidth="md"
      onClose={(_, reason) => !pending && reason === 'escapeKeyDown' && close()}
    >
      <DialogTitle id={titleId}>{t('new')}</DialogTitle>
      <DialogContent dividers>
        {!account ? (
          <AccountLookup token={token} choose={setAccount} />
        ) : (
          <Stack spacing={2.5} component="fieldset" disabled={pending} sx={{ m: 0, p: 0, border: 0, minWidth: 0 }}>
            <Paper variant="outlined" sx={{ p: 2, overflowWrap: 'anywhere' }}>
              <Typography variant="h6" component="p">
                {account.displayName || account.email}
              </Typography>
              {account.displayName && <Typography>{account.email}</Typography>}
              <Typography variant="body2" color="text.secondary">
                {t('deal.accountLabel', { id: account.userId })}
              </Typography>
              {account.name && <Typography variant="body2">{referralUrl(account.name, shortLinks)}</Typography>}
              <Button
                onClick={() => {
                  setConfirmed(false);
                  setAccount(null);
                  setInstagram('');
                  setShortName('');
                  setApplePageId('');
                }}
              >
                {t('deal.change')}
              </Button>
            </Paper>
            <Stack spacing={2} direction={{ xs: 'column', sm: 'row' }}>
              <TextField
                required
                fullWidth
                label={t('deal.instagram')}
                value={instagram}
                error={!!instagram && !validHandle}
                onChange={(event) => {
                  setInstagram(event.target.value);
                  setConfirmed(false);
                }}
                autoComplete="off"
              />
              <TextField
                fullWidth
                label={t('deal.short')}
                value={shortName}
                error={!validName}
                slotProps={{ htmlInput: { maxLength: 6 } }}
                helperText={t('deal.shortHint')}
                onChange={(event) => setShortName(event.target.value)}
              />
            </Stack>
            <TextField
              label={t('deal.apple')}
              value={applePageId}
              error={!validApplePage}
              onChange={(event) => setApplePageId(event.target.value)}
            />
            <Stack spacing={2} direction={{ xs: 'column', sm: 'row' }}>
              <TextField
                required
                fullWidth
                type="date"
                label={t('deal.start')}
                value={startsAt}
                helperText={t('deal.now')}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: todayUtc() } }}
                onChange={(event) => setStartsAt(event.target.value)}
              />
              <TextField
                required
                fullWidth
                label={t('deal.currency')}
                value={currency}
                error={!currencyValid}
                slotProps={{ htmlInput: { maxLength: 3 } }}
                onChange={(event) => setCurrency(event.target.value.toUpperCase())}
              />
              <TextField
                required
                fullWidth
                label={t('deal.budget')}
                value={budget}
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 } }}
                onChange={(event) => setBudget(event.target.value)}
              />
            </Stack>
            <Divider />
            <Box>
              <Typography component="h3" variant="h6">
                {t('deal.milestones')}
              </Typography>
              <Typography color="text.secondary" variant="body2">
                {t('deal.rules')}
              </Typography>
            </Box>
            {drafts.map((rule, index) => (
              <MilestoneRow
                key={index}
                position={index}
                rule={rule}
                change={(changes) =>
                  setDrafts(drafts.map((item, position) => (position === index ? { ...item, ...changes } : item)))
                }
                remove={
                  drafts.length === 1 ? undefined : () => setDrafts(drafts.filter((_, position) => position !== index))
                }
              />
            ))}
            <Button
              variant="outlined"
              disabled={drafts.length >= 30}
              onClick={() => setDrafts([...drafts, emptyRule()])}
            >
              {t('deal.add')}
            </Button>
            <Alert severity={balanced ? 'success' : 'info'}>
              <Typography>{t('deal.allocated', { amount: money(totalCents), budget: money(budgetCents) })}</Typography>
              {!valid && t('deal.limits')}
              {valid && totalCents < budgetCents && t('deal.remaining', { amount: money(budgetCents - totalCents) })}
              {valid && totalCents > budgetCents && t('deal.excess', { amount: money(totalCents - budgetCents) })}
            </Alert>
            <FormControlLabel
              control={<Checkbox checked={confirmed} onChange={(_, checked) => setConfirmed(checked)} />}
              label={t('deal.confirm')}
            />
            {failed && <Alert severity="error">{t('saveFailed')}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={pending} onClick={close}>
          {t('cancel')}
        </Button>
        {account && (
          <Button variant="contained" disabled={!ready} onClick={() => void create()}>
            {t('deal.create')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
