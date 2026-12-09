'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';
import {
  ADMIN_NATIVE_RELEASE_POLICIES,
  ADMIN_SET_NATIVE_RELEASE_POLICY,
  type AdminNativeReleasePoliciesQueryResponse,
  type AdminSetNativeReleasePolicyMutationResponse,
  type AdminSetNativeReleasePolicyMutationVariables,
  type NativeReleasePolicy,
  type SetNativeReleasePolicyInput,
} from '@boardsesh/graphql/operations/native-release-policies';
import { compareNumericVersions, parseNumericVersion } from '@boardsesh/shared-schema/mobile-store-release';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { themeTokens } from '@/app/theme/theme-config';

type PolicyDraft = {
  platform: 'ios' | 'android';
  nativeVersion: string;
  firstFixedVersion: string;
  reason: string;
};

const EMPTY_DRAFT: PolicyDraft = { platform: 'ios', nativeVersion: '', firstFixedVersion: '', reason: '' };
const MAX_REASON_LENGTH = 1000;

/** Remount on an account-token change so rows, notes and drafts never cross sessions. */
export default function NativeReleasePoliciesPanel() {
  const { token } = useWsAuthToken();
  return token ? <AuthenticatedNativeReleasePoliciesPanel key={token} token={token} /> : null;
}

function AuthenticatedNativeReleasePoliciesPanel({ token }: { token: string }) {
  const { t, i18n } = useTranslation('admin');
  const [policies, setPolicies] = useState<NativeReleasePolicy[]>([]);
  const [draft, setDraft] = useState<PolicyDraft>(EMPTY_DRAFT);
  const [editingPolicy, setEditingPolicy] = useState<NativeReleasePolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const mountedRef = useRef(false);
  const requestGenerationRef = useRef(0);
  const writeInFlightRef = useRef(false);

  const loadPolicies = useCallback(async () => {
    const generation = ++requestGenerationRef.current;
    setLoading(true);
    setLoadFailed(false);
    setPolicies([]);
    try {
      const response =
        await createGraphQLHttpClient(token).request<AdminNativeReleasePoliciesQueryResponse>(
          ADMIN_NATIVE_RELEASE_POLICIES,
        );
      if (!mountedRef.current || generation !== requestGenerationRef.current) return;
      setPolicies(response.adminNativeReleasePolicies);
    } catch {
      if (mountedRef.current && generation === requestGenerationRef.current) setLoadFailed(true);
    } finally {
      if (mountedRef.current && generation === requestGenerationRef.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    mountedRef.current = true;
    void loadPolicies();
    return () => {
      mountedRef.current = false;
      requestGenerationRef.current += 1;
    };
  }, [loadPolicies]);

  const nativeVersion = draft.nativeVersion.trim();
  const firstFixedVersion = draft.firstFixedVersion.trim();
  const nativeInvalid = nativeVersion.length > 0 && parseNumericVersion(nativeVersion) === null;
  const fixedInvalid = firstFixedVersion.length > 0 && compareNumericVersions(firstFixedVersion, nativeVersion) !== 1;
  const reasonInvalid = draft.reason.trim().length > MAX_REASON_LENGTH;
  const canSave = nativeVersion.length > 0 && !nativeInvalid && !fixedInvalid && !reasonInvalid;
  const controlsDisabled = loading || loadFailed || saving;

  const clearDraft = () => {
    setDraft(EMPTY_DRAFT);
    setEditingPolicy(null);
  };

  const savePolicy = async (input: SetNativeReleasePolicyInput) => {
    if (!mountedRef.current || controlsDisabled || writeInFlightRef.current) return;
    writeInFlightRef.current = true;
    setSaving(true);
    setSaveFailed(false);
    setSaved(false);
    try {
      const response = await createGraphQLHttpClient(token).request<
        AdminSetNativeReleasePolicyMutationResponse,
        AdminSetNativeReleasePolicyMutationVariables
      >(ADMIN_SET_NATIVE_RELEASE_POLICY, { input });
      if (!mountedRef.current) return;
      const savedPolicy = response.adminSetNativeReleasePolicy;
      setPolicies((previous) =>
        [
          ...previous.filter(
            (policy) => policy.platform !== savedPolicy.platform || policy.nativeVersion !== savedPolicy.nativeVersion,
          ),
          savedPolicy,
        ].sort(
          (left, right) =>
            left.platform.localeCompare(right.platform) ||
            (compareNumericVersions(right.nativeVersion, left.nativeVersion) ?? 0),
        ),
      );
      clearDraft();
      setSaved(true);
    } catch {
      if (mountedRef.current) setSaveFailed(true);
    } finally {
      writeInFlightRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const editPolicy = (policy: NativeReleasePolicy) => {
    setDraft({
      platform: policy.platform,
      nativeVersion: policy.nativeVersion,
      firstFixedVersion: policy.firstFixedVersion ?? '',
      reason: policy.reason ?? '',
    });
    setEditingPolicy(policy);
    setSaveFailed(false);
  };

  return (
    <Stack spacing={2}>
      <Typography variant="h6" sx={{ fontWeight: 600 }}>
        {t('nativeReleases.heading')}
      </Typography>
      <Typography variant="body2">{t('nativeReleases.description')}</Typography>
      <Typography variant="body2" sx={{ color: themeTokens.neutral[500] }}>
        {t('nativeReleases.behavior')}
      </Typography>

      {loadFailed && (
        <Alert
          severity="error"
          action={<Button onClick={() => void loadPolicies()}>{t('nativeReleases.retry')}</Button>}
        >
          {t('nativeReleases.loadFailed')}
        </Alert>
      )}
      {saveFailed && <Alert severity="error">{t('nativeReleases.saveFailed')}</Alert>}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Box
          component="form"
          onSubmit={(event: React.FormEvent) => {
            event.preventDefault();
            if (!canSave) return;
            void savePolicy({
              platform: draft.platform,
              nativeVersion,
              bad: true,
              firstFixedVersion: firstFixedVersion || null,
              reason: draft.reason.trim() || null,
            });
          }}
          sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}
        >
          <TextField
            select
            label={t('nativeReleases.platform')}
            value={draft.platform}
            onChange={(event) => {
              const platform = event.target.value;
              if (platform === 'ios' || platform === 'android') setDraft((previous) => ({ ...previous, platform }));
            }}
            disabled={controlsDisabled || editingPolicy !== null}
          >
            <MenuItem value="ios">{t('nativeReleases.ios')}</MenuItem>
            <MenuItem value="android">{t('nativeReleases.android')}</MenuItem>
          </TextField>
          <TextField
            label={t('nativeReleases.nativeVersion')}
            value={draft.nativeVersion}
            onChange={(event) => setDraft((previous) => ({ ...previous, nativeVersion: event.target.value }))}
            disabled={controlsDisabled || editingPolicy !== null}
            error={nativeInvalid}
            helperText={nativeInvalid ? t('nativeReleases.versionInvalid') : undefined}
            slotProps={{ htmlInput: { maxLength: 50 } }}
          />
          <TextField
            label={t('nativeReleases.firstFixedVersion')}
            value={draft.firstFixedVersion}
            onChange={(event) => setDraft((previous) => ({ ...previous, firstFixedVersion: event.target.value }))}
            disabled={controlsDisabled}
            error={fixedInvalid}
            helperText={fixedInvalid ? t('nativeReleases.fixedInvalid') : t('nativeReleases.firstFixedHelp')}
            slotProps={{ htmlInput: { maxLength: 50 } }}
          />
          <TextField
            label={t('nativeReleases.reason')}
            value={draft.reason}
            onChange={(event) => setDraft((previous) => ({ ...previous, reason: event.target.value }))}
            disabled={controlsDisabled}
            error={reasonInvalid}
            helperText={reasonInvalid ? t('nativeReleases.reasonInvalid') : t('nativeReleases.reasonHelp')}
            multiline
            minRows={2}
            slotProps={{ htmlInput: { maxLength: MAX_REASON_LENGTH + 1 } }}
          />
          <Stack direction="row" spacing={1} sx={{ gridColumn: '1 / -1' }}>
            <Button type="submit" variant="contained" disabled={controlsDisabled || !canSave}>
              {t(editingPolicy?.bad ? 'nativeReleases.save' : 'nativeReleases.markBad')}
            </Button>
            {editingPolicy && (
              <Button onClick={clearDraft} disabled={saving}>
                {t('nativeReleases.cancelEdit')}
              </Button>
            )}
          </Stack>
        </Box>
      </Paper>

      {loading ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <CircularProgress size={20} aria-label={t('nativeReleases.loading')} />
          <Typography variant="body2">{t('nativeReleases.loading')}</Typography>
        </Box>
      ) : !loadFailed && policies.length === 0 ? (
        <Alert severity="info">{t('nativeReleases.empty')}</Alert>
      ) : policies.length > 0 ? (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('nativeReleases.platform')}</TableCell>
                <TableCell>{t('nativeReleases.nativeVersion')}</TableCell>
                <TableCell>{t('nativeReleases.status')}</TableCell>
                <TableCell>{t('nativeReleases.firstFixedVersion')}</TableCell>
                <TableCell>{t('nativeReleases.reason')}</TableCell>
                <TableCell>{t('nativeReleases.updatedAt')}</TableCell>
                <TableCell>{t('nativeReleases.actions')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {policies.map((policy) => (
                <TableRow key={`${policy.platform}:${policy.nativeVersion}`}>
                  <TableCell>
                    {t(policy.platform === 'ios' ? 'nativeReleases.ios' : 'nativeReleases.android')}
                  </TableCell>
                  <TableCell>{policy.nativeVersion}</TableCell>
                  <TableCell>
                    <Chip size="small" label={t(policy.bad ? 'nativeReleases.bad' : 'nativeReleases.cleared')} />
                  </TableCell>
                  <TableCell>
                    {policy.firstFixedVersion ?? (policy.bad ? t('nativeReleases.waitingForFix') : '')}
                  </TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{policy.reason}</TableCell>
                  <TableCell>{new Date(policy.updatedAt).toLocaleString(i18n.language)}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1}>
                      <Button disabled={controlsDisabled} onClick={() => editPolicy(policy)}>
                        {t(policy.bad ? 'nativeReleases.edit' : 'nativeReleases.markBad')}
                      </Button>
                      {policy.bad && (
                        <Button
                          disabled={controlsDisabled}
                          onClick={() =>
                            void savePolicy({
                              platform: policy.platform,
                              nativeVersion: policy.nativeVersion,
                              bad: false,
                              firstFixedVersion: policy.firstFixedVersion,
                              reason: policy.reason,
                            })
                          }
                        >
                          {t('nativeReleases.clearBad')}
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
      <Snackbar
        open={saved}
        autoHideDuration={5000}
        onClose={() => setSaved(false)}
        message={t('nativeReleases.saved')}
      />
    </Stack>
  );
}
