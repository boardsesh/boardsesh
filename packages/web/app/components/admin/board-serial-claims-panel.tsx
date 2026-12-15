'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from 'next-auth/react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ADMIN_BOARD_SERIAL_CLAIMS, CLOSE_BOARD_SERIAL_CLAIM } from '@boardsesh/graphql/operations';
import type {
  AdminBoardSerialClaimsQuery,
  AdminBoardSerialClaimsQueryVariables,
  CloseBoardSerialClaimMutation,
  CloseBoardSerialClaimMutationVariables,
} from '@boardsesh/graphql/generated/graphql';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { guardedFetch } from '@/app/lib/auth/session-guard';
import { webClientIdentityHeaders } from '@/app/lib/client-identity';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import LocaleLink from '@/app/components/i18n/locale-link';
import ConfirmDialog from '@/app/components/gym-entity/manage/confirm-dialog';

type Claim = AdminBoardSerialClaimsQuery['adminBoardSerialClaims'][number];

function ClaimPhoto({ uuid, token, onClose }: { uuid: string; token: string; onClose: () => void }) {
  const { t } = useTranslation('admin');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const load = async () => {
      const base = getBackendHttpUrl();
      if (!base) {
        setFailed(true);
        return;
      }
      try {
        const response = await guardedFetch(`${base}/api/board-serial-claims?claimUuid=${encodeURIComponent(uuid)}`, {
          headers: { Authorization: `Bearer ${token}`, ...webClientIdentityHeaders() },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok || response.headers.get('Content-Type') !== 'image/jpeg') {
          throw new Error('Photo unavailable');
        }
        const photo = await response.blob();
        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(photo);
          setPhotoUrl(objectUrl);
        }
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      }
    };
    void load();
    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [token, uuid]);
  return (
    <Dialog open className="ph-no-capture ph-block" onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('boardReports.claim.photo')}</DialogTitle>
      <DialogContent>
        {failed && <Alert severity="error">{t('boardReports.claim.photoError')}</Alert>}
        {!failed && !photoUrl && <CircularProgress size={24} />}
        {photoUrl && <Box component="img" src={photoUrl} alt={t('boardReports.claim.photo')} sx={{ width: '100%' }} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('boardReports.confirm.cancel')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function BoardSerialClaimsPanel() {
  const { t } = useTranslation('admin');
  const { data: session } = useSession();
  const { token, isLoading } = useWsAuthToken();
  if (isLoading) {
    return <CircularProgress size={24} />;
  }
  if (!token || !session?.user?.id) {
    return <Alert severity="error">{t('auth.signInRequired')}</Alert>;
  }
  // A different account never inherits the previous admin's data. Keep the
  // claims out of query persistence and fetch photos only on demand.
  return <ClaimQueue key={session.user.id} token={token} />;
}

function ClaimQueue({ token }: { token: string }) {
  const { t, i18n } = useTranslation('admin');
  const [claims, setClaims] = useState<Claim[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Claim | null>(null);
  const [closeFailed, setCloseFailed] = useState(false);
  const closing = useRef(false);

  useEffect(() => {
    let active = true;
    setBusy(true);
    setFailed(false);
    void createGraphQLHttpClient(token)
      .request<AdminBoardSerialClaimsQuery, AdminBoardSerialClaimsQueryVariables>(ADMIN_BOARD_SERIAL_CLAIMS, { offset })
      .then(({ adminBoardSerialClaims }) => {
        if (active) {
          setClaims((previous) => [...previous.slice(0, offset), ...adminBoardSerialClaims]);
          setMore(adminBoardSerialClaims.length === 50);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          setClaims([]);
          setMore(false);
          setPhoto(null);
          setConfirm(null);
        }
      })
      .finally(() => {
        if (active) {
          setBusy(false);
        }
      });
    return () => {
      active = false;
    };
  }, [token, offset, refresh]);

  const reload = () => {
    setOffset(0);
    setRefresh((index) => index + 1);
  };

  const closeClaim = async () => {
    if (!confirm || closing.current) {
      return;
    }
    closing.current = true;
    setCloseFailed(false);
    setBusy(true);
    setConfirm(null);
    try {
      await createGraphQLHttpClient(token).request<
        CloseBoardSerialClaimMutation,
        CloseBoardSerialClaimMutationVariables
      >(CLOSE_BOARD_SERIAL_CLAIM, { claimUuid: confirm.uuid });
      setClaims([]);
      reload();
    } catch {
      setCloseFailed(true);
      setBusy(false);
    } finally {
      closing.current = false;
    }
  };

  return (
    <Stack spacing={2} className="ph-no-capture ph-block">
      <Typography color="text.secondary">{t('boardReports.claim.description')}</Typography>
      {failed && (
        <Alert severity="error" action={<Button onClick={reload}>{t('boardReports.retry')}</Button>}>
          {t('boardReports.error')}
        </Alert>
      )}
      {closeFailed && <Alert severity="error">{t('boardReports.snackbar.failed')}</Alert>}
      {!failed && !busy && claims.length === 0 && <Typography>{t('boardReports.empty')}</Typography>}
      {claims.map((claim) => (
        <Paper key={claim.uuid} variant="outlined" sx={{ p: 2, overflowWrap: 'anywhere' }}>
          <Stack spacing={1}>
            <Typography variant="h6" component="h2">
              {claim.gymName} · {claim.boardName}
            </Typography>
            <Typography>{t('boardReports.claim.serial', { serial: claim.serialNumber })}</Typography>
            <Typography variant="body2" color="text.secondary">
              {claim.claimantName} · {new Date(claim.createdAt).toLocaleString(i18n.language)}
            </Typography>
            {claim.currentTarget ? (
              <Stack direction="row" flexWrap="wrap" gap={2}>
                {claim.boardUuid && (
                  <Typography component="code" variant="caption" sx={{ userSelect: 'all' }}>
                    {claim.boardUuid}
                  </Typography>
                )}
                {claim.boardSlug && (
                  <Link component={LocaleLink} href={`/b/${encodeURIComponent(claim.boardSlug)}`}>
                    {t('boardReports.kind.board')}
                  </Link>
                )}
                {claim.gymUuid && (
                  <Link component={LocaleLink} href={`/gym/${claim.gymUuid}/manage?tab=boards`}>
                    {t('boardReports.actions.openGym')}
                  </Link>
                )}
              </Stack>
            ) : (
              <Alert severity="warning">{t('boardReports.claim.stale')}</Alert>
            )}
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {claim.hasPhoto && <Button onClick={() => setPhoto(claim.uuid)}>{t('boardReports.claim.photo')}</Button>}
              <Button disabled={busy} onClick={() => setConfirm(claim)}>
                {t('boardReports.claim.close')}
              </Button>
            </Stack>
          </Stack>
        </Paper>
      ))}
      {busy && <CircularProgress size={24} />}
      {more && !busy && <Button onClick={() => setOffset(claims.length)}>{t('boardReports.loadMore')}</Button>}
      {photo && <ClaimPhoto uuid={photo} token={token} onClose={() => setPhoto(null)} />}
      <ConfirmDialog
        open={Boolean(confirm)}
        title={t('boardReports.claim.close')}
        body={t('boardReports.claim.confirm')}
        confirmLabel={t('boardReports.claim.close')}
        cancelLabel={t('boardReports.confirm.cancel')}
        onClose={() => setConfirm(null)}
        onConfirm={() => void closeClaim()}
      />
    </Stack>
  );
}
