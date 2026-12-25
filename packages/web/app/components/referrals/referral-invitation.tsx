'use client';

import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { loadCatalog } from '@boardsesh/i18n/catalog-loader';
import {
  CLAIM_REFERRAL,
  SEARCH_REFERRAL_CREATORS,
  parseReferralName,
  type ReferralCreator,
} from '@boardsesh/shared-schema/referrals';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { I18nProvider } from '@/app/lib/i18n/client';
import { useDocumentLocale } from '@/app/lib/i18n/document-locale-context';

interface InvitationProps {
  token: string;
  deadline: string;
  invitation: string | null;
  settings: boolean;
  confirmed: boolean;
  finish: (accepted: boolean, original: string | null) => void;
}

// Marketing pages render without the application's translation provider.
// Load this catalog only once an account is eligible.
export default function ReferralInvitation(props: InvitationProps) {
  const locale = useDocumentLocale();
  const { data: catalog } = useQuery({
    queryKey: ['referral-catalog', locale],
    queryFn: async () => (await loadCatalog(locale, 'referralAdmin')).default,
    staleTime: Infinity,
  });
  if (!catalog) {
    return null;
  }
  return (
    <I18nProvider locale={locale} resources={{ referralAdmin: catalog }}>
      <InvitationDialog {...props} />
    </I18nProvider>
  );
}

export function InvitationDialog({ token, deadline, invitation, settings, confirmed, finish }: InvitationProps) {
  const { t, i18n } = useTranslation('referralAdmin');
  const [open, setOpen] = useState(!settings);
  // Only an explicit edit pins the name. An empty draft is a deliberate clear.
  const [draft, setDraft] = useState<{ name: string; original: string | null } | null>(null);
  const name = draft?.name ?? invitation ?? '';
  function changeName(nextName: string) {
    setDraft({ name: nextName, original: draft ? draft.original : invitation });
    setError(false);
  }
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(true);
  const titleId = useId();
  const candidate = parseReferralName(name);
  const handle = name.trim().startsWith('@') ? name.trim() : '';

  async function submit(choice: string | null) {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setError(false);
    try {
      const result = await createGraphQLHttpClient(token).request<{ claimReferral: boolean }>(CLAIM_REFERRAL, {
        name: choice,
      });
      if (choice && !result.claimReferral) {
        setError(true);
        return;
      }
    } catch {
      if (choice) {
        setError(true);
        return;
      }
      // A failed dismissal must never trap a climber in an optional dialog.
    } finally {
      setSubmitting(false);
    }
    setOpen(false);
    setDraft(null);
    setSearching(false);
    finish(Boolean(choice), draft ? draft.original : invitation);
  }

  if (confirmed) {
    return (
      <Snackbar open={showConfirmation} autoHideDuration={5000} onClose={() => setShowConfirmation(false)}>
        <Alert severity="success">{t('invite.saved')}</Alert>
      </Snackbar>
    );
  }
  return (
    <>
      {settings && (
        <Button onClick={() => setOpen(true)} fullWidth sx={{ mt: 1 }}>
          {t('invite.add')}
        </Button>
      )}
      <Dialog
        open={open || Boolean(invitation) || Boolean(draft) || searching}
        maxWidth="xs"
        fullWidth
        aria-labelledby={titleId}
        onClose={() => void submit(null)}
      >
        <DialogTitle id={titleId}>{t('invite.title')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              {t('invite.privacy')}
            </Typography>
            {searching ? (
              <CreatorSearch
                token={token}
                initialSearch={handle}
                onSelect={(creator) => {
                  changeName(creator.name);
                  setSearching(false);
                }}
              />
            ) : (
              <TextField
                label={t('invite.link')}
                error={Boolean(name.trim()) && !candidate}
                helperText={handle ? t('invite.handleHint') : undefined}
                value={name}
                fullWidth
                autoComplete="off"
                disabled={submitting}
                onChange={(event) => changeName(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 64, autoCapitalize: 'none', spellCheck: false } }}
              />
            )}
            <Button disabled={submitting} onClick={() => setSearching(!searching)}>
              {searching ? t('invite.type') : t('invite.search')}
            </Button>
            {error && <Alert severity="error">{t('invite.failed')}</Alert>}
            <Typography variant="body2" color="text.secondary">
              {t('invite.deadline', {
                date: new Date(deadline).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
              })}
            </Typography>
            {!searching && (
              <Button variant="contained" disabled={submitting || !candidate} onClick={() => void submit(candidate)}>
                {candidate ? t('invite.confirmName', { name: candidate }) : t('invite.confirm')}
              </Button>
            )}
            <Button disabled={submitting} onClick={() => void submit(null)}>
              {t('invite.skip')}
            </Button>
          </Stack>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Only the approved directory can return suggestions. Exact links never run a search. */
function CreatorSearch({
  token,
  initialSearch,
  onSelect,
}: {
  token: string;
  initialSearch: string;
  onSelect: (creator: ReferralCreator) => void;
}) {
  const { t } = useTranslation('referralAdmin');
  const [search, setSearch] = useState(initialSearch);
  const [matches, setMatches] = useState<ReferralCreator[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const query = search.trim().replace(/^@/, '');
  async function find(event: React.FormEvent) {
    event.preventDefault();
    if (!query || loading) {
      return;
    }
    setLoading(true);
    setFailed(false);
    setMatches(null);
    try {
      const result = await createGraphQLHttpClient(token).request<{ searchReferralCreators: ReferralCreator[] }>(
        SEARCH_REFERRAL_CREATORS,
        { query },
      );
      setMatches(result.searchReferralCreators);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }
  return (
    <Stack component="form" onSubmit={find} spacing={1}>
      <TextField
        label={t('invite.creator')}
        value={search}
        disabled={loading}
        autoComplete="off"
        slotProps={{ htmlInput: { maxLength: 31, autoCapitalize: 'none', spellCheck: false } }}
        onChange={(event) => {
          setMatches(null);
          setSearch(event.target.value);
        }}
      />
      <Button variant="outlined" type="submit" disabled={loading || !query}>
        {t('search')}
      </Button>
      {matches?.length === 0 && <Typography role="status">{t('invite.noCreators')}</Typography>}
      {matches?.map((creator) => (
        <Button key={creator.instagram} onClick={() => onSelect(creator)}>
          {'@' + creator.instagram}
        </Button>
      ))}
      {failed && <Alert severity="error">{t('loadFailed')}</Alert>}
    </Stack>
  );
}
