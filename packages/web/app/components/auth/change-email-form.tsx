'use client';

import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Typography from '@mui/material/Typography';
import TextField from '@mui/material/TextField';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import { requestAccountEmail } from '@boardsesh/auth-protocol/account-email-client';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { guardedFetch } from '@/app/lib/auth/session-guard';
import { FormShell, FormField, FormActions, focusFirstInvalidAfterRender } from '@/app/components/form';
import { validateLoginFields, type LoginErrors } from './validate-fields';

type ChangeEmailProps = {
  email: string;
  bearer?: string;
  unverified?: boolean;
  pendingEmail?: string;
  onSent: (newEmail: string) => void;
  onCancel: () => void;
  onUnavailable: (status: 'disabled' | 'unavailable') => void;
};

export function ChangeEmailForm({
  email,
  bearer,
  unverified,
  pendingEmail,
  onSent,
  onCancel,
  onUnavailable,
}: ChangeEmailProps) {
  const { t, i18n } = useTranslation('auth');
  const formId = useId();
  const [newEmail, setNewEmail] = useState(pendingEmail ?? '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<LoginErrors>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) {
      return;
    }
    setFailure('');
    const target = newEmail.trim();
    const validation = validateLoginFields({ email: target, password }, t);
    if (normalizeAccountEmail(target) === normalizeAccountEmail(email)) {
      validation.email = t('accountEmail.sameEmail');
    }
    setErrors(validation);
    if (validation.email || validation.password) {
      focusFirstInvalidAfterRender(formId);
      return;
    }
    setBusy(true);
    const result = await requestAccountEmail(
      getBackendHttpUrl(),
      { action: 'change', email, newEmail: target, password, locale: i18n.language },
      bearer,
      bearer ? guardedFetch : fetch,
    );
    setBusy(false);
    setPassword('');
    switch (result.status) {
      case 'pending':
      case 'sent':
        onSent(result.pendingEmail ?? target);
        return;
      case 'disabled':
      case 'unavailable':
        setFailure(t('accountEmail.unavailable'));
        return onUnavailable(result.status);
      case 'rate_limited':
        return setFailure(t('accountEmail.rateLimited'));
      case 'conflict':
        return setFailure(t('accountEmail.conflict'));
      case 'password_required':
        return setFailure(t('accountEmail.passwordRequired'));
      case 'invalid':
        return setFailure(t('accountEmail.invalid'));
      default:
        return setFailure(t('accountEmail.unavailable'));
    }
  }

  return (
    <FormShell id={formId} error={failure} onSubmit={submit}>
      {bearer && (
        <Typography variant="body2" color="text.secondary">
          {t('accountEmail.keepCurrent')} {!unverified && t('accountEmail.notify')}
        </Typography>
      )}
      <FormField label={t('accountEmail.newEmail')} error={errors.email}>
        {(field) => (
          <TextField
            type="email"
            autoComplete="email"
            autoFocus
            fullWidth
            id={field.id}
            value={newEmail}
            disabled={busy}
            onChange={(event) => {
              setNewEmail(event.target.value);
              setErrors((current) => ({ ...current, email: undefined }));
              setFailure('');
            }}
            error={Boolean(field.error)}
            slotProps={{ htmlInput: { autoCapitalize: 'none', 'aria-describedby': field.describedBy } }}
          />
        )}
      </FormField>
      <FormField label={t('accountEmail.password')} error={errors.password}>
        {(field) => (
          <TextField
            type="password"
            autoComplete="current-password"
            fullWidth
            id={field.id}
            value={password}
            disabled={busy}
            onChange={(event) => {
              setPassword(event.target.value);
              setErrors((current) => ({ ...current, password: undefined }));
              setFailure('');
            }}
            error={Boolean(field.error)}
            slotProps={{ htmlInput: { 'aria-describedby': field.describedBy } }}
          />
        )}
      </FormField>
      <FormActions
        submitLabel={t('accountEmail.submit')}
        submitting={busy}
        layout="stacked"
        onCancel={onCancel}
        cancelLabel={t('accountEmail.cancel')}
      />
    </FormShell>
  );
}
