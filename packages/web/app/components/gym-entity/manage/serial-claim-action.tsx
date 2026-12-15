'use client';

import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import AttachFileOutlined from '@mui/icons-material/AttachFileOutlined';
import { AURORA_BOARDS, type UserBoard } from '@boardsesh/shared-schema';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { guardedFetch } from '@/app/lib/auth/session-guard';
import { webClientIdentityHeaders } from '@/app/lib/client-identity';
import { encodePhotoThroughCanvas } from './encode-gym-photo';
import {
  GYM_PHOTO_ACCEPTED_MIME_TYPES,
  GYM_PHOTO_MAX_INPUT_BYTES,
  GYM_PHOTO_MAX_INPUT_MB,
  GYM_PHOTO_MAX_UPLOAD_BYTES,
  GYM_PHOTO_MAX_UPLOAD_MB,
  resolvePhotoEncodingPlan,
} from './photo-image-utils';

type ClaimTarget = { board: Pick<UserBoard, 'uuid' | 'name' | 'boardType'>; gymUuid: string };

export function SerialClaimAction({ board, gymUuid, disabled }: ClaimTarget & { disabled: boolean }) {
  const { t } = useTranslation('kiosk');
  const [open, setOpen] = useState(false);
  if (!AURORA_BOARDS.some((type) => type === board.boardType)) {
    return null;
  }
  return (
    <>
      <Button
        size="small"
        disabled={disabled}
        sx={{ height: 'auto', minHeight: 32, overflowWrap: 'anywhere' }}
        onClick={() => setOpen(true)}
      >
        {t('manage.boards.claim.action')}
      </Button>
      {open && <SerialClaimDialog board={board} gymUuid={gymUuid} onClose={() => setOpen(false)} />}
    </>
  );
}

function SerialClaimDialog({ board, gymUuid, onClose }: ClaimTarget & { onClose: () => void }) {
  const { t } = useTranslation('kiosk');
  const { token } = useWsAuthToken();
  const [serial, setSerial] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [invalidPhoto, setInvalidPhoto] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<'pending' | 'submitted' | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const valid = /^[A-Za-z0-9:-]{4,32}$/.test(serial.trim());

  const selectPhoto = (file: File) => {
    setPhoto(file);
    setInvalidPhoto(true);
    setError('');
    if (!resolvePhotoEncodingPlan(file.type)) {
      setError(t('manage.profile.photo.unsupportedType'));
    } else if (file.size > GYM_PHOTO_MAX_INPUT_BYTES) {
      setError(t('manage.profile.photo.tooLarge', { maxMb: GYM_PHOTO_MAX_INPUT_MB }));
    } else {
      setInvalidPhoto(false);
    }
  };

  const submit = async () => {
    if (!valid || invalidPhoto || !token || submitting.current) {
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const base = getBackendHttpUrl();
      if (!base) {
        setError(t('manage.boards.claim.error'));
        return;
      }
      const form = new FormData();
      form.append('gymUuid', gymUuid);
      form.append('boardUuid', board.uuid);
      form.append('serialNumber', serial.trim());
      if (photo) {
        const plan = resolvePhotoEncodingPlan(photo.type);
        const jpeg = plan && (await encodePhotoThroughCanvas(photo, plan).catch(() => null));
        if (!jpeg) {
          setError(t('manage.profile.photo.unsupportedType'));
          return;
        }
        if (jpeg.size > GYM_PHOTO_MAX_UPLOAD_BYTES) {
          setError(t('manage.profile.photo.uploadTooLarge', { maxMb: GYM_PHOTO_MAX_UPLOAD_MB }));
          return;
        }
        form.append('photo', jpeg, 'controller.jpg');
      }
      const response = await guardedFetch(`${base}/api/board-serial-claims`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, ...webClientIdentityHeaders() },
        body: form,
      });
      const receipt: { status?: string } = await response.json();
      if (
        (response.status === 201 && receipt.status === 'submitted') ||
        (response.status === 409 && receipt.status === 'pending')
      ) {
        setSerial('');
        setPhoto(null);
        setResult(receipt.status);
      } else {
        setError(t('manage.boards.claim.error'));
      }
    } catch {
      setError(t('manage.boards.claim.error'));
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  return (
    <Dialog
      open
      fullWidth
      maxWidth="xs"
      className="ph-no-capture ph-block"
      onClose={busy ? undefined : onClose}
      slotProps={{ paper: { sx: { mx: 2, width: '100%', overflowWrap: 'anywhere' } } }}
      sx={{
        '& .MuiButton-root': { height: 'auto', minHeight: 40, py: 0.75, lineHeight: 1.4, overflowWrap: 'anywhere' },
      }}
    >
      <DialogTitle>{t('manage.boards.claim.title', { board: board.name })}</DialogTitle>
      <DialogContent>
        {result ? (
          <Alert severity={result === 'submitted' ? 'success' : 'info'}>
            {result === 'submitted' ? t('manage.boards.claim.submitted') : t('manage.boards.claim.pending')}
          </Alert>
        ) : (
          <Stack spacing={2}>
            <DialogContentText>{t('manage.boards.claim.description')}</DialogContentText>
            <TextField
              fullWidth
              required
              label={t('manage.boards.claim.serial')}
              autoComplete="off"
              value={serial}
              onChange={(event) => setSerial(event.target.value)}
              slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: 'characters' } }}
              disabled={busy}
              error={Boolean(serial) && !valid}
              helperText={serial && !valid ? t('manage.boards.claim.invalid') : undefined}
            />
            <input
              ref={picker}
              hidden
              type="file"
              accept={GYM_PHOTO_ACCEPTED_MIME_TYPES.join(',')}
              aria-label={t('manage.boards.claim.photo')}
              onChange={(event) => {
                const selected = event.target.files?.[0];
                event.target.value = '';
                if (selected) {
                  selectPhoto(selected);
                }
              }}
            />
            {photo ? (
              <Button
                disabled={busy}
                onClick={() => {
                  setPhoto(null);
                  setInvalidPhoto(false);
                  setError('');
                }}
              >
                {t('manage.boards.claim.remove', { file: photo.name })}
              </Button>
            ) : (
              <Button
                variant="outlined"
                disabled={busy}
                startIcon={<AttachFileOutlined />}
                onClick={() => picker.current?.click()}
              >
                {t('manage.boards.claim.photo')}
              </Button>
            )}
            {(error || !token) && <Alert severity="error">{error || t('manage.boards.claim.error')}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {result ? t('manage.boards.addDialog.close') : t('manage.boards.cancel')}
        </Button>
        {!result && (
          <Button
            variant="contained"
            loading={busy}
            disabled={!valid || invalidPhoto || !token}
            onClick={() => void submit()}
          >
            {t('manage.boards.claim.send')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
