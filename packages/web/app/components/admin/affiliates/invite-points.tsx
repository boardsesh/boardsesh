'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import {
  ADMIN_REFERRAL_INVITE_BLOCKS,
  ADMIN_REFERRAL_INVITE_EVENTS,
  ADMIN_REFERRAL_INVITES,
  SET_REFERRAL_COHORT_POINTS,
  SET_REFERRAL_INVITE_POINTS,
  SET_REFERRAL_INVITER_POINTS,
  type AdminReferralInvite,
  type AdminReferralInviteBlocks,
  type AdminReferralInviteEvent,
  type ReferralAccount,
} from '@boardsesh/shared-schema/referrals';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { AccountLookup } from './deal-editor';
import { ReasonForm } from './reason-form';

/**
 * The admin points veto for invites (#8409, `referral-integration.md` 10).
 * Points only: cash bonuses and `referrals.excluded` never change here. Global
 * admins only, enforced by the resolvers.
 */
export default function InvitePoints({ token }: { token: string }) {
  const { t } = useTranslation('referralAdmin');
  const [open, setOpen] = useState(false);
  const [inviter, setInviter] = useState<ReferralAccount | null>(null);
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          {t('points.title')}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('points.intro')}
        </Typography>
        <Button sx={{ alignSelf: 'flex-start' }} variant="outlined" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('points.close') : t('points.open')}
        </Button>
        {open && !inviter && <AccountLookup token={token} choose={setInviter} />}
        {open && inviter && (
          <>
            <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
              <Typography variant="body2">
                {t('points.inviter', { name: inviter.displayName ?? inviter.email })}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t('deal.accountLabel', { id: inviter.userId })}
              </Typography>
              <Button size="small" sx={{ ml: 'auto' }} onClick={() => setInviter(null)}>
                {t('deal.change')}
              </Button>
            </Stack>
            <InviteList key={inviter.userId} token={token} inviterId={inviter.userId} />
          </>
        )}
      </Stack>
    </Paper>
  );
}

type Selection =
  | { type: 'invite'; referredUserId: string; earnsPoints: boolean }
  | { type: 'month'; month: string; earnsPoints: boolean }
  | { type: 'inviter'; earnsPoints: boolean };

function groupByMonth(invites: readonly AdminReferralInvite[]) {
  const months = new Map<string, AdminReferralInvite[]>();
  for (const invite of invites) {
    months.set(invite.cohortMonth, [...(months.get(invite.cohortMonth) ?? []), invite]);
  }
  // Newest cohort first; invites inside a month keep their invite order.
  return [...months.entries()].sort(([left], [right]) => right.localeCompare(left));
}

function InviteList({ token, inviterId }: { token: string; inviterId: string }) {
  const { t, i18n } = useTranslation('referralAdmin');
  const client = useQueryClient();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [monthChanged, setMonthChanged] = useState<number | null>(null);
  const {
    data: invites,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['admin-referral-invites', inviterId],
    queryFn: async () => {
      const result = await createGraphQLHttpClient(token).request<{ adminReferralInvites: AdminReferralInvite[] }>(
        ADMIN_REFERRAL_INVITES,
        { inviterId },
      );
      return result.adminReferralInvites;
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  // Lasting blocks: a vetoed month or a stopped inviter covers invites added later too.
  const blocksQuery = useQuery({
    queryKey: ['admin-referral-invite-blocks', inviterId],
    queryFn: async () => {
      const result = await createGraphQLHttpClient(token).request<{
        adminReferralInviteBlocks: AdminReferralInviteBlocks;
      }>(ADMIN_REFERRAL_INVITE_BLOCKS, { inviterId });
      return result.adminReferralInviteBlocks;
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const blocks = blocksQuery.data;
  const busy = pending || isFetching || blocksQuery.isFetching;
  const monthLabel = (month: string) =>
    new Date(`${month}-01T00:00:00Z`).toLocaleString(i18n.language, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });

  function choose(next: Selection | null) {
    setSelection(next);
    setReason('');
    setFailed(false);
    setMonthChanged(null);
  }

  async function change() {
    if (!selection || !reason.trim() || pending) {
      return;
    }
    setPending(true);
    setFailed(false);
    const graphql = createGraphQLHttpClient(token);
    try {
      if (selection.type === 'invite') {
        const { referredUserId, earnsPoints } = selection;
        const result = await graphql.request<{ setReferralInvitePoints: boolean }>(SET_REFERRAL_INVITE_POINTS, {
          referredUserId,
          earnsPoints,
          reason: reason.trim(),
        });
        if (result.setReferralInvitePoints) {
          choose(null);
        } else {
          setFailed(true);
        }
      } else if (selection.type === 'inviter') {
        const result = await graphql.request<{ setReferralInviterPoints: boolean }>(SET_REFERRAL_INVITER_POINTS, {
          inviterId,
          earnsPoints: selection.earnsPoints,
          reason: reason.trim(),
        });
        if (result.setReferralInviterPoints) {
          choose(null);
        } else {
          setFailed(true);
        }
      } else {
        const { month, earnsPoints } = selection;
        const result = await graphql.request<{ setReferralCohortPoints: number }>(SET_REFERRAL_COHORT_POINTS, {
          inviterId,
          month,
          earnsPoints,
          reason: reason.trim(),
        });
        choose(null);
        setMonthChanged(result.setReferralCohortPoints);
      }
      await Promise.all([
        refetch(),
        blocksQuery.refetch(),
        client.invalidateQueries({ queryKey: ['admin-referral-invite-events'] }),
      ]);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  // `stale`: a refetch changed the state the admin chose from, as claim-review guards it.
  const form = (confirmLabel: string, earnsPoints: boolean, stale: boolean, hint?: string) => (
    <ReasonForm
      reason={reason}
      setReason={setReason}
      hint={hint}
      failed={failed}
      pending={pending}
      disabled={isFetching || blocksQuery.isFetching || failed || stale}
      confirmLabel={confirmLabel}
      earnsPoints={earnsPoints}
      cancel={() => choose(null)}
      confirm={() => void change()}
    />
  );

  return (
    <Stack spacing={2}>
      {isFetching && <LinearProgress />}
      {(isError || blocksQuery.isError) && (
        <Alert
          severity="error"
          action={<Button onClick={() => void Promise.all([refetch(), blocksQuery.refetch()])}>{t('refresh')}</Button>}
        >
          {t('loadFailed')}
        </Alert>
      )}
      {blocks && (
        <Stack spacing={1}>
          <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
            {blocks.allInvites && <Chip size="small" color="error" label={t('points.allStopped')} />}
            {selection?.type !== 'inviter' && (
              <Button
                size="small"
                sx={{ ml: 'auto' }}
                color={blocks.allInvites ? 'primary' : 'error'}
                disabled={busy}
                onClick={() => choose({ type: 'inviter', earnsPoints: blocks.allInvites })}
              >
                {blocks.allInvites ? t('points.resumeAll') : t('points.stopAll')}
              </Button>
            )}
          </Stack>
          {selection?.type === 'inviter' &&
            form(
              selection.earnsPoints ? t('points.resumeAll') : t('points.stopAll'),
              selection.earnsPoints,
              // Stale once a refetch shows the account already in the chosen state.
              selection.earnsPoints !== blocks.allInvites,
              selection.earnsPoints ? t('points.resumeAllHint') : t('points.stopAllHint'),
            )}
        </Stack>
      )}
      {monthChanged !== null && (
        <Alert severity="success" onClose={() => setMonthChanged(null)}>
          {t('points.monthChanged', { count: monthChanged })}
        </Alert>
      )}
      {invites?.length === 0 && <Typography>{t('points.empty')}</Typography>}
      {invites &&
        groupByMonth(invites).map(([month, cohort]) => {
          const monthBlocked = blocks?.months.includes(month) ?? false;
          const anyVetoed = monthBlocked || cohort.some((invite) => invite.vetoed);
          const label = monthLabel(month);
          const points = cohort.reduce((total, invite) => total + invite.livePoints, 0);
          const monthSelection = selection?.type === 'month' && selection.month === month ? selection : null;
          const monthButton = (earnsPoints: boolean) => (
            <Button
              size="small"
              color={earnsPoints ? 'primary' : 'error'}
              disabled={busy || !blocks}
              onClick={() => choose({ type: 'month', month, earnsPoints })}
            >
              {earnsPoints ? t('points.restoreMonth') : t('points.vetoMonth')}
            </Button>
          );
          return (
            <Stack key={month} spacing={1.5} component="section" aria-label={label}>
              <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>
                  {t('points.month', { month: label, count: cohort.length, points })}
                </Typography>
                {monthBlocked && <Chip size="small" color="error" label={t('points.monthVetoed')} />}
                {!monthSelection && (
                  <Stack direction="row" spacing={1} sx={{ ml: 'auto' }}>
                    {!monthBlocked && monthButton(false)}
                    {anyVetoed && monthButton(true)}
                  </Stack>
                )}
              </Stack>
              {monthSelection &&
                form(
                  monthSelection.earnsPoints ? t('points.restoreMonth') : t('points.vetoMonth'),
                  monthSelection.earnsPoints,
                  // Stale once a refetch leaves nothing for the chosen action to change.
                  monthSelection.earnsPoints ? !anyVetoed : monthBlocked,
                  t('points.monthHint', { month: label }),
                )}
              {cohort.map((invite) => {
                const selected = selection?.type === 'invite' && selection.referredUserId === invite.referredUserId;
                return (
                  <InviteRow
                    key={invite.referredUserId}
                    token={token}
                    invite={invite}
                    busy={busy}
                    selected={selected}
                    select={() =>
                      choose({ type: 'invite', referredUserId: invite.referredUserId, earnsPoints: invite.vetoed })
                    }
                    form={
                      selected
                        ? form(
                            invite.vetoed ? t('points.restore') : t('points.veto'),
                            invite.vetoed,
                            selection?.earnsPoints !== invite.vetoed,
                          )
                        : null
                    }
                  />
                );
              })}
            </Stack>
          );
        })}
    </Stack>
  );
}

function InviteRow({
  token,
  invite,
  busy,
  selected,
  select,
  form,
}: {
  token: string;
  invite: AdminReferralInvite;
  busy: boolean;
  selected: boolean;
  select: () => void;
  form: React.ReactNode;
}) {
  const { t, i18n } = useTranslation('referralAdmin');
  const [history, setHistory] = useState(false);
  const yesNo = (value: boolean) => (value ? t('points.yes') : t('points.no'));
  return (
    <Stack spacing={1} sx={{ borderLeft: 2, borderColor: 'divider', pl: 2 }}>
      <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <Typography variant="body2">{t('deal.accountLabel', { id: invite.referredUserId })}</Typography>
        {invite.dealAttributed && <Chip size="small" color="primary" variant="outlined" label={t('points.deal')} />}
        {invite.vetoed && <Chip size="small" color="error" label={t('points.vetoed')} />}
        {invite.needsReview && <Chip size="small" color="warning" label={t('audit.uncertain')} />}
        {invite.excluded && <Chip size="small" label={t('audit.excluded')} />}
        <Stack direction="row" spacing={1} sx={{ ml: 'auto' }}>
          <Button size="small" aria-expanded={history} onClick={() => setHistory(!history)}>
            {history ? t('points.hideHistory') : t('points.history')}
          </Button>
          {!selected && (
            <Button size="small" color={invite.vetoed ? 'primary' : 'error'} disabled={busy} onClick={select}>
              {invite.vetoed ? t('points.restore') : t('points.veto')}
            </Button>
          )}
        </Stack>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {t('points.state', {
          // UTC, like the cohort month the invite is listed under.
          signup: new Date(invite.signedUpAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }),
          activated: yesNo(invite.activated),
          retained: yesNo(invite.retained),
          points: invite.livePoints,
        })}
      </Typography>
      {form}
      {history && <InviteHistory token={token} referredUserId={invite.referredUserId} />}
    </Stack>
  );
}

function InviteHistory({ token, referredUserId }: { token: string; referredUserId: string }) {
  const { t, i18n } = useTranslation('referralAdmin');
  const { data: events, isError } = useQuery({
    queryKey: ['admin-referral-invite-events', referredUserId],
    queryFn: async () => {
      const result = await createGraphQLHttpClient(token).request<{
        adminReferralInviteEvents: AdminReferralInviteEvent[];
      }>(ADMIN_REFERRAL_INVITE_EVENTS, { referredUserId });
      return result.adminReferralInviteEvents;
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  if (isError) {
    return <Alert severity="error">{t('loadFailed')}</Alert>;
  }
  if (!events) {
    return <LinearProgress />;
  }
  if (events.length === 0) {
    return <Typography variant="body2">{t('points.noHistory')}</Typography>;
  }
  return (
    <Stack component="ol" spacing={1} sx={{ m: 0, pl: 2 }}>
      {events.map((event, index) => (
        <li key={`${event.createdAt}-${event.kind}-${index}`}>
          <Typography variant="body2">
            {t('points.event', {
              action: event.action === 'vetoed' ? t('points.vetoedAction') : t('points.restoredAction'),
              kind:
                event.kind === 'community_referral_retention' ? t('points.retentionKind') : t('points.activationKind'),
              date: new Date(event.createdAt).toLocaleString(i18n.language, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
              admin: event.adminId,
            })}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {event.reason}
          </Typography>
        </li>
      ))}
    </Stack>
  );
}
