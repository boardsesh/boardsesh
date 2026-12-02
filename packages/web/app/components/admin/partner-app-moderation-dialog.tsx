'use client';

import React, { useState } from 'react';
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

/** Matches `PARTNER_MODERATION_REASON_MAX_LENGTH` in the backend. */
export const MODERATION_REASON_MAX_LENGTH = 500;
/** Matches `PARTNER_DEVELOPER_MESSAGE_MAX_LENGTH` in the backend. */
export const DEVELOPER_MESSAGE_MAX_LENGTH = 1000;

export type PartnerModerationAction = 'suspend' | 'unsuspend' | 'ban' | 'unban';

export interface PartnerModerationInput {
  reason: string;
  /** Null when the admin left it empty, and always for an unban, which sends no email. */
  developerMessage: string | null;
}

interface PartnerModerationDialogProps {
  action: PartnerModerationAction;
  /** The app's name for suspend and unsuspend, the developer's for ban and unban. */
  subject: string;
  /** When set, the admin types exactly this (one of Boardsesh's own apps) before confirming. */
  confirmName?: string;
  onCancel: () => void;
  /** Resolves once the change is saved; a rejection keeps the dialog open with an error. */
  onConfirm: (input: PartnerModerationInput) => Promise<void>;
}

/** The first GraphQL error code a graphql-request failure carries. */
function errorExtensions(error: unknown): { code: string | null; reason: string | null } {
  const errors = (
    error as { response?: { errors?: Array<{ extensions?: { code?: unknown; reason?: unknown } }> } } | null
  )?.response?.errors;
  const { code, reason } = errors?.[0]?.extensions ?? {};
  return { code: typeof code === 'string' ? code : null, reason: typeof reason === 'string' ? reason : null };
}

function useCopy(action: PartnerModerationAction, subject: string) {
  const { t } = useTranslation('admin');
  switch (action) {
    case 'suspend':
      return {
        title: t('partnerApps.moderation.suspend.title', { name: subject }),
        body: t('partnerApps.moderation.suspend.body'),
        reasonHelp: t('partnerApps.moderation.suspend.reasonHelp'),
        confirm: t('partnerApps.moderation.suspend.confirm'),
        destructive: true,
        emails: true,
      };
    case 'unsuspend':
      return {
        title: t('partnerApps.moderation.unsuspend.title', { name: subject }),
        body: t('partnerApps.moderation.unsuspend.body'),
        reasonHelp: t('partnerApps.moderation.unsuspend.reasonHelp'),
        confirm: t('partnerApps.moderation.unsuspend.confirm'),
        destructive: false,
        emails: true,
      };
    case 'ban':
      return {
        title: t('partnerApps.moderation.ban.title', { name: subject }),
        body: t('partnerApps.moderation.ban.body'),
        reasonHelp: t('partnerApps.moderation.ban.reasonHelp'),
        confirm: t('partnerApps.moderation.ban.confirm'),
        destructive: true,
        emails: true,
      };
    case 'unban':
      return {
        title: t('partnerApps.moderation.unban.title', { name: subject }),
        body: t('partnerApps.moderation.unban.body'),
        reasonHelp: t('partnerApps.moderation.unban.reasonHelp'),
        confirm: t('partnerApps.moderation.unban.confirm'),
        destructive: false,
        emails: false,
      };
  }
}

/**
 * The confirm step in front of every suspend, unsuspend, ban and unban: a
 * required reason, and for the three that email the developer an optional
 * message that goes in the email. The reason never does.
 */
export default function PartnerModerationDialog({
  action,
  subject,
  confirmName,
  onCancel,
  onConfirm,
}: PartnerModerationDialogProps) {
  const { t } = useTranslation('admin');
  const copy = useCopy(action, subject);
  const [reason, setReason] = useState('');
  const [developerMessage, setDeveloperMessage] = useState('');
  const [typedName, setTypedName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmedReason = reason.trim();
  const nameConfirmed = confirmName === undefined || typedName.trim() === confirmName;
  const ready = trimmedReason.length > 0 && nameConfirmed;

  const confirm = async () => {
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm({
        reason: trimmedReason,
        developerMessage: copy.emails ? developerMessage.trim() || null : null,
      });
    } catch (failure) {
      const { code, reason } = errorExtensions(failure);
      setError(
        reason === 'DEVELOPER_BANNED'
          ? t('partnerApps.moderation.errors.developerBanned')
          : reason === 'TARGET_IS_ADMIN'
            ? t('partnerApps.moderation.errors.targetIsAdmin')
            : code === 'RATE_LIMITED'
              ? t('partnerApps.moderation.errors.rateLimited')
              : code === 'NOT_FOUND'
                ? t('partnerApps.moderation.errors.notFound')
                : code === 'BAD_USER_INPUT'
                  ? t('partnerApps.moderation.errors.invalid')
                  : t('partnerApps.moderation.errors.generic'),
      );
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={saving ? undefined : onCancel}
      fullWidth
      maxWidth="sm"
      slotProps={{
        paper: { sx: { mx: { xs: 2, sm: 4 }, width: { xs: 'calc(100% - 32px)', sm: 'calc(100% - 64px)' } } },
      }}
    >
      <DialogTitle>{copy.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <DialogContentText>{copy.body}</DialogContentText>
          <TextField
            label={t('partnerApps.moderation.reason')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            helperText={copy.reasonHelp}
            required
            fullWidth
            multiline
            minRows={2}
            disabled={saving}
            autoFocus
            slotProps={{ htmlInput: { maxLength: MODERATION_REASON_MAX_LENGTH } }}
          />
          {confirmName !== undefined && (
            <TextField
              label={t('partnerApps.moderation.confirmName', { name: confirmName })}
              value={typedName}
              onChange={(event) => setTypedName(event.target.value)}
              helperText={t('partnerApps.moderation.confirmNameHelp')}
              error={typedName.length > 0 && !nameConfirmed}
              required
              fullWidth
              disabled={saving}
              slotProps={{ htmlInput: { autoComplete: 'off', spellCheck: false } }}
            />
          )}
          {copy.emails && (
            <TextField
              label={t('partnerApps.moderation.message')}
              value={developerMessage}
              onChange={(event) => setDeveloperMessage(event.target.value)}
              helperText={t('partnerApps.moderation.messageHelp')}
              fullWidth
              multiline
              minRows={3}
              disabled={saving}
              slotProps={{ htmlInput: { maxLength: DEVELOPER_MESSAGE_MAX_LENGTH } }}
            />
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={saving}>
          {t('partnerApps.moderation.cancel')}
        </Button>
        <Button
          variant="contained"
          color={copy.destructive ? 'error' : 'primary'}
          disabled={!ready || saving}
          onClick={() => void confirm()}
        >
          {copy.confirm}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
