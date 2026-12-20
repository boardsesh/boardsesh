'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type {
  AdminPartnerApp,
  AdminPartnerDeveloperEmailResult,
  AdminPartnerDeveloperModerationResult,
} from '@boardsesh/shared-schema';
import {
  ADMIN_PARTNER_APPS,
  BAN_PARTNER_DEVELOPER,
  SUSPEND_PARTNER_APP,
  UNBAN_PARTNER_DEVELOPER,
  UNSUSPEND_PARTNER_APP,
  UPDATE_PARTNER_APP_LIMITS,
  VERIFY_PARTNER_DEVELOPER_EMAIL,
  type AdminPartnerAppsQueryResponse,
  type AdminPartnerAppsQueryVariables,
  type BanPartnerDeveloperMutationResponse,
  type BanPartnerDeveloperMutationVariables,
  type SuspendPartnerAppMutationResponse,
  type SuspendPartnerAppMutationVariables,
  type UnbanPartnerDeveloperMutationResponse,
  type UnbanPartnerDeveloperMutationVariables,
  type UnsuspendPartnerAppMutationResponse,
  type UnsuspendPartnerAppMutationVariables,
  type UpdatePartnerAppLimitsMutationResponse,
  type UpdatePartnerAppLimitsMutationVariables,
  type VerifyPartnerDeveloperEmailMutationResponse,
  type VerifyPartnerDeveloperEmailMutationVariables,
} from '@boardsesh/graphql/operations';
import { PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS } from '@boardsesh/auth-protocol/auth-time';
import SignInAgainDialog from '@/app/developers/apps/sign-in-again-dialog';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { classifyConsoleError } from '@/app/lib/developer-apps/console-errors';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import PartnerAppHistory from './partner-app-history';
import PartnerModerationDialog, {
  type PartnerModerationAction,
  type PartnerModerationInput,
} from './partner-app-moderation-dialog';

const PAGE_SIZE = 50;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
/** Where a fresh sign-in comes back to after a refused suspend or ban. */
const ADMIN_PARTNER_APPS_PATH = '/admin/partner-apps';

// Below `md` the table becomes one stacked card per app: CSS media queries
// through responsive sx values, so the layout never waits for JavaScript.
const ROW_SX = { display: { xs: 'block', md: 'table-row' } } as const;
const CELL_SX = {
  display: { xs: 'block', md: 'table-cell' },
  borderBottom: { xs: 'none', md: undefined },
  py: { xs: 1, md: 2 },
} as const;
const HISTORY_CELL_SX = { ...CELL_SX, borderBottom: undefined, pt: 0 } as const;
const COLUMN_LABEL_SX = { display: { xs: 'block', md: 'none' } } as const;

interface ModerationTarget {
  action: PartnerModerationAction;
  app: AdminPartnerApp;
}

function parseCap(input: string): number | null {
  if (!/^\d+$/.test(input)) {
    return null;
  }
  const cap = Number(input);
  return Number.isInteger(cap) && cap >= 0 && cap <= POSTGRES_INTEGER_MAX ? cap : null;
}

function isSuspended(app: AdminPartnerApp): boolean {
  return app.disabled || app.suspendedAt !== null;
}

function appLabel(app: AdminPartnerApp): string {
  return app.name || app.clientId;
}

function developerLabel(app: AdminPartnerApp): string {
  return app.ownerName || app.ownerEmail || app.ownerUserId;
}

function PartnerAppRow({
  app,
  token,
  historyVersion,
  onSaved,
  onModerate,
}: {
  app: AdminPartnerApp;
  token: string;
  historyVersion: number;
  onSaved: (app: AdminPartnerApp) => void;
  onModerate: (target: ModerationTarget) => void;
}) {
  const { t } = useTranslation('admin');
  const [activeCap, setActiveCap] = useState(String(app.maxActiveConnections));
  const [dailyCap, setDailyCap] = useState(String(app.maxNewConnectionsPerDay));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const parsedActive = parseCap(activeCap);
  const parsedDaily = parseCap(dailyCap);
  const invalid = parsedActive === null || parsedDaily === null;
  const changed = parsedActive !== app.maxActiveConnections || parsedDaily !== app.maxNewConnectionsPerDay;
  const suspended = isSuspended(app);

  useEffect(() => {
    setActiveCap(String(app.maxActiveConnections));
    setDailyCap(String(app.maxNewConnectionsPerDay));
  }, [app.maxActiveConnections, app.maxNewConnectionsPerDay]);

  const save = async () => {
    if (invalid || saving) {
      return;
    }
    setSaving(true);
    setError(false);
    setSaved(false);
    try {
      const result = await createGraphQLHttpClient(token).request<
        UpdatePartnerAppLimitsMutationResponse,
        UpdatePartnerAppLimitsMutationVariables
      >(UPDATE_PARTNER_APP_LIMITS, {
        input: { clientId: app.clientId, maxActiveConnections: parsedActive, maxNewConnectionsPerDay: parsedDaily },
      });
      onSaved(result.updatePartnerAppLimits);
      setSaved(true);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <TableRow sx={ROW_SX}>
        <TableCell sx={CELL_SX}>
          <Stack spacing={0.5} sx={{ alignItems: 'flex-start', minWidth: 0 }}>
            <Typography sx={{ overflowWrap: 'anywhere' }}>{appLabel(app)}</Typography>
            <Typography variant="caption" component="div" sx={{ overflowWrap: 'anywhere' }}>
              {app.clientId}
            </Typography>
            {app.publisherName && <Typography variant="body2">{app.publisherName}</Typography>}
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
              <Chip
                size="small"
                variant="outlined"
                color={suspended ? 'warning' : 'success'}
                label={t(suspended ? 'partnerApps.suspended' : 'partnerApps.active')}
              />
              {app.ownerIsAdmin && (
                <Chip size="small" variant="outlined" color="info" label={t('partnerApps.boardseshApp')} />
              )}
            </Stack>
            {suspended && app.suspensionReason && (
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                {t('partnerApps.reason', { reason: app.suspensionReason })}
              </Typography>
            )}
            {suspended && app.suspendedAt && (
              <Typography variant="caption" color="text.secondary">
                {t('partnerApps.suspendedBy', {
                  name: app.suspendedByName || app.suspendedByUserId || t('partnerApps.unknownAdmin'),
                  date: new Date(app.suspendedAt).toLocaleString(),
                })}
              </Typography>
            )}
          </Stack>
        </TableCell>
        <TableCell sx={CELL_SX}>
          <Typography variant="overline" sx={COLUMN_LABEL_SX}>
            {t('partnerApps.developer')}
          </Typography>
          <Stack spacing={0.5} sx={{ alignItems: 'flex-start', minWidth: 0 }}>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {app.ownerName || app.ownerUserId}
            </Typography>
            <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>
              {app.ownerEmail}
            </Typography>
            {/* The developer console's own email proof, which open mode requires; never the legacy stamp. */}
            <Chip
              size="small"
              variant="outlined"
              color={app.ownerEmailVerified ? 'success' : 'default'}
              label={t(app.ownerEmailVerified ? 'partnerApps.emailVerified' : 'partnerApps.emailNotVerified')}
            />
            {app.ownerBan && (
              <>
                <Chip size="small" variant="outlined" color="error" label={t('partnerApps.banned')} />
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  {t('partnerApps.reason', { reason: app.ownerBan.reason })}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('partnerApps.bannedBy', {
                    name: app.ownerBan.bannedByName || app.ownerBan.bannedByUserId,
                    date: new Date(app.ownerBan.bannedAt).toLocaleString(),
                  })}
                </Typography>
                {app.ownerBan.matchedByAddress && (
                  <Typography variant="caption" color="text.secondary">
                    {t('partnerApps.bannedByAddress')}
                  </Typography>
                )}
              </>
            )}
            {/* A banned developer is refused (the server refuses too): unban first. With no
                address listed there is nothing the admin could check, so the action is off. */}
            {!app.ownerEmailVerified && !app.ownerBan && (
              <Button
                variant="outlined"
                disabled={!app.ownerEmail}
                onClick={() => onModerate({ action: 'verifyEmail', app })}
              >
                {t('partnerApps.verifyEmailAction')}
              </Button>
            )}
            {/* A global admin cannot be banned (the server refuses too): their apps are Boardsesh's own. */}
            {!app.ownerIsAdmin && (
              <Button
                color={app.ownerBan ? 'primary' : 'error'}
                variant="outlined"
                onClick={() => onModerate({ action: app.ownerBan ? 'unban' : 'ban', app })}
              >
                {t(app.ownerBan ? 'partnerApps.unbanAction' : 'partnerApps.banAction')}
              </Button>
            )}
          </Stack>
        </TableCell>
        <TableCell sx={CELL_SX}>
          <Typography variant="overline" sx={COLUMN_LABEL_SX}>
            {t('partnerApps.connections')}
          </Typography>
          {t('partnerApps.usage', { active: app.activeConnections, recent: app.newConnectionsLast24Hours })}
        </TableCell>
        <TableCell sx={CELL_SX}>
          <Stack spacing={1}>
            <TextField
              label={t('partnerApps.activeLimit')}
              value={activeCap}
              size="small"
              type="number"
              disabled={saving}
              error={parsedActive === null}
              slotProps={{ htmlInput: { min: 0, max: POSTGRES_INTEGER_MAX, step: 1 } }}
              onChange={(event) => {
                setActiveCap(event.target.value);
                setSaved(false);
              }}
            />
            <TextField
              label={t('partnerApps.dailyLimit')}
              value={dailyCap}
              size="small"
              type="number"
              disabled={saving}
              error={parsedDaily === null}
              slotProps={{ htmlInput: { min: 0, max: POSTGRES_INTEGER_MAX, step: 1 } }}
              onChange={(event) => {
                setDailyCap(event.target.value);
                setSaved(false);
              }}
            />
            {invalid && (
              <Typography color="error" variant="caption">
                {t('partnerApps.invalidLimit')}
              </Typography>
            )}
          </Stack>
        </TableCell>
        <TableCell sx={CELL_SX}>
          <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
            <Button disabled={invalid || !changed || saving} onClick={() => void save()}>
              {t('partnerApps.save')}
            </Button>
            {error && <Alert severity="error">{t('partnerApps.saveError')}</Alert>}
            {saved && (
              <Typography role="status" variant="body2">
                {t('partnerApps.saved')}
              </Typography>
            )}
            <Button
              color={suspended ? 'primary' : 'warning'}
              variant="outlined"
              // A banned developer's apps come back only after the unban.
              disabled={suspended && app.ownerBan !== null}
              onClick={() => onModerate({ action: suspended ? 'unsuspend' : 'suspend', app })}
            >
              {t(suspended ? 'partnerApps.unsuspendAction' : 'partnerApps.suspendAction')}
            </Button>
            {suspended && app.ownerBan && (
              <Typography variant="caption" color="text.secondary">
                {t('partnerApps.unsuspendNeedsUnban')}
              </Typography>
            )}
          </Stack>
        </TableCell>
      </TableRow>
      <TableRow sx={ROW_SX}>
        <TableCell colSpan={5} sx={HISTORY_CELL_SX}>
          <PartnerAppHistory clientId={app.clientId} appName={appLabel(app)} token={token} version={historyVersion} />
        </TableCell>
      </TableRow>
    </>
  );
}

export default function PartnerAppsPanel() {
  const { t } = useTranslation('admin');
  const { token } = useWsAuthToken();
  const [apps, setApps] = useState<AdminPartnerApp[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [moderating, setModerating] = useState<ModerationTarget | null>(null);
  const [moderationNotice, setModerationNotice] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [signInAgain, setSignInAgain] = useState(false);
  const requestGeneration = useRef(0);
  const currentToken = useRef(token);
  currentToken.current = token;

  const load = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setError(false);
    if (!token) {
      setApps([]);
      setLoading(false);
      return;
    }
    try {
      const result = await createGraphQLHttpClient(token).request<
        AdminPartnerAppsQueryResponse,
        AdminPartnerAppsQueryVariables
      >(ADMIN_PARTNER_APPS, { input: { query: query || undefined, limit: PAGE_SIZE, offset } });
      if (generation !== requestGeneration.current || token !== currentToken.current) {
        return;
      }
      setApps(result.adminPartnerApps.apps);
      setTotalCount(result.adminPartnerApps.totalCount);
      setHasMore(result.adminPartnerApps.hasMore);
    } catch {
      if (generation === requestGeneration.current && token === currentToken.current) {
        setError(true);
      }
    } finally {
      if (generation === requestGeneration.current && token === currentToken.current) {
        setLoading(false);
      }
    }
  }, [token, query, offset]);

  useEffect(() => {
    void load();
    return () => {
      requestGeneration.current += 1;
    };
  }, [load]);

  const replaceApps = useCallback((updated: AdminPartnerApp[]) => {
    const byClient = new Map(updated.map((app) => [app.clientId, app]));
    setApps((previous) => previous.map((candidate) => byClient.get(candidate.clientId) ?? candidate));
  }, []);

  /** Every row of that developer takes the new ban state, the ones the result lists in full. */
  const applyDeveloperResult = useCallback((result: AdminPartnerDeveloperModerationResult) => {
    const byClient = new Map(result.apps.map((app) => [app.clientId, app]));
    setApps((previous) =>
      previous.map(
        (candidate) =>
          byClient.get(candidate.clientId) ??
          (candidate.ownerUserId === result.developerUserId ? { ...candidate, ownerBan: result.ban } : candidate),
      ),
    );
  }, []);

  /** Every row of that developer takes the proof state; the server read it after the change. */
  const applyDeveloperEmailResult = useCallback((result: AdminPartnerDeveloperEmailResult) => {
    const byClient = new Map(result.apps.map((app) => [app.clientId, app]));
    setApps((previous) =>
      previous.map(
        (candidate) =>
          byClient.get(candidate.clientId) ??
          (candidate.ownerUserId === result.developerUserId ? { ...candidate, ownerEmailVerified: true } : candidate),
      ),
    );
  }, []);

  /** Sends one moderation and applies the result; resolves with whether anything changed. */
  const sendModeration = async (
    target: ModerationTarget,
    { reason, developerMessage }: PartnerModerationInput,
  ): Promise<boolean> => {
    // The dialog shows a rejection as an error, so a signed-out page never sits on "saving".
    if (!token) {
      throw new Error('Not signed in');
    }
    const client = createGraphQLHttpClient(token);
    let changed: boolean;
    switch (target.action) {
      case 'suspend': {
        const { suspendPartnerApp } = await client.request<
          SuspendPartnerAppMutationResponse,
          SuspendPartnerAppMutationVariables
        >(SUSPEND_PARTNER_APP, { input: { clientId: target.app.clientId, reason, developerMessage } });
        if (suspendPartnerApp.app) {
          replaceApps([suspendPartnerApp.app]);
        }
        changed = suspendPartnerApp.changed;
        break;
      }
      case 'unsuspend': {
        const { unsuspendPartnerApp } = await client.request<
          UnsuspendPartnerAppMutationResponse,
          UnsuspendPartnerAppMutationVariables
        >(UNSUSPEND_PARTNER_APP, { input: { clientId: target.app.clientId, reason, developerMessage } });
        if (unsuspendPartnerApp.app) {
          replaceApps([unsuspendPartnerApp.app]);
        }
        changed = unsuspendPartnerApp.changed;
        break;
      }
      case 'ban': {
        const { banPartnerDeveloper } = await client.request<
          BanPartnerDeveloperMutationResponse,
          BanPartnerDeveloperMutationVariables
        >(BAN_PARTNER_DEVELOPER, { input: { developerUserId: target.app.ownerUserId, reason, developerMessage } });
        applyDeveloperResult(banPartnerDeveloper);
        changed = banPartnerDeveloper.changed;
        break;
      }
      case 'unban': {
        const { unbanPartnerDeveloper } = await client.request<
          UnbanPartnerDeveloperMutationResponse,
          UnbanPartnerDeveloperMutationVariables
        >(UNBAN_PARTNER_DEVELOPER, { input: { developerUserId: target.app.ownerUserId, reason } });
        applyDeveloperResult(unbanPartnerDeveloper);
        changed = unbanPartnerDeveloper.changed;
        break;
      }
      case 'verifyEmail': {
        // The address the dialog showed: the server refuses if the account's address is no longer it.
        const email = target.app.ownerEmail;
        if (!email) {
          throw new Error('No address to verify');
        }
        const { verifyPartnerDeveloperEmail } = await client.request<
          VerifyPartnerDeveloperEmailMutationResponse,
          VerifyPartnerDeveloperEmailMutationVariables
        >(VERIFY_PARTNER_DEVELOPER_EMAIL, { input: { developerUserId: target.app.ownerUserId, email, reason } });
        applyDeveloperEmailResult(verifyPartnerDeveloperEmail);
        changed = verifyPartnerDeveloperEmail.changed;
        break;
      }
    }
    return changed;
  };

  const moderate = async (target: ModerationTarget, input: PartnerModerationInput) => {
    const name =
      target.action === 'suspend' || target.action === 'unsuspend' ? appLabel(target.app) : developerLabel(target.app);
    let changed: boolean;
    try {
      changed = await sendModeration(target, input);
    } catch (error) {
      // Suspend, ban and verify email need a sign-in from the last few minutes:
      // the console's dialog sends the admin through sign-in and back here.
      if (classifyConsoleError(error).kind !== 'sign-in-again') {
        throw error;
      }
      setModerating(null);
      setSignInAgain(true);
      return;
    }
    setModerating(null);
    setHistoryVersion((previous) => previous + 1);
    if (target.action === 'verifyEmail') {
      setModerationNotice(
        t(changed ? 'partnerApps.moderation.verifyEmail.done' : 'partnerApps.moderation.verifyEmail.unchanged', {
          name,
        }),
      );
    } else if (!changed) {
      setModerationNotice(t('partnerApps.moderation.unchanged'));
    } else if (target.action === 'suspend') {
      setModerationNotice(t('partnerApps.moderation.suspend.done', { name }));
    } else if (target.action === 'unsuspend') {
      setModerationNotice(t('partnerApps.moderation.unsuspend.done', { name }));
    } else if (target.action === 'ban') {
      setModerationNotice(t('partnerApps.moderation.ban.done', { name }));
    } else {
      setModerationNotice(t('partnerApps.moderation.unban.done', { name }));
    }
  };

  const renderPartnerAppsResult = () => {
    if (loading) {
      return <CircularProgress aria-label={t('partnerApps.loading')} />;
    }
    if (error) {
      return (
        <Alert severity="error" action={<Button onClick={() => void load()}>{t('partnerApps.retry')}</Button>}>
          {t('partnerApps.loadError')}
        </Alert>
      );
    }
    return (
      <>
        <Typography>
          {t('partnerApps.total', {
            count: totalCount,
          })}
        </Typography>
        {apps.length === 0 ? (
          <Typography>{t('partnerApps.empty')}</Typography>
        ) : (
          <TableContainer>
            <Table
              sx={{
                display: {
                  xs: 'block',
                  md: 'table',
                },
              }}
            >
              <TableHead
                sx={{
                  display: {
                    xs: 'none',
                    md: 'table-header-group',
                  },
                }}
              >
                <TableRow>
                  <TableCell>{t('partnerApps.app')}</TableCell>
                  <TableCell>{t('partnerApps.developer')}</TableCell>
                  <TableCell>{t('partnerApps.connections')}</TableCell>
                  <TableCell>{t('partnerApps.limits')}</TableCell>
                  <TableCell>{t('partnerApps.actions')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody
                sx={{
                  display: {
                    xs: 'block',
                    md: 'table-row-group',
                  },
                }}
              >
                {token &&
                  apps.map((app) => (
                    <PartnerAppRow
                      key={app.clientId}
                      app={app}
                      token={token}
                      historyVersion={historyVersion}
                      onModerate={(target) => {
                        setModerationNotice(null);
                        setModerating(target);
                      }}
                      onSaved={(updated) => {
                        if (token === currentToken.current) {
                          replaceApps([updated]);
                          setHistoryVersion((previous) => previous + 1);
                        }
                      }}
                    />
                  ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        <Stack direction="row" spacing={2}>
          <Button disabled={offset === 0} onClick={() => setOffset((previous) => Math.max(0, previous - PAGE_SIZE))}>
            {t('partnerApps.previous')}
          </Button>
          <Button disabled={!hasMore} onClick={() => setOffset((previous) => previous + PAGE_SIZE)}>
            {t('partnerApps.next')}
          </Button>
        </Stack>
      </>
    );
  };
  return (
    <Stack spacing={2}>
      <Alert severity="info">{t('partnerApps.limitsHelp')}</Alert>
      {moderationNotice && (
        <Alert severity="success" onClose={() => setModerationNotice(null)}>
          {moderationNotice}
        </Alert>
      )}
      <Box
        component="form"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setQuery(queryInput.trim());
        }}
        sx={{ display: 'flex', gap: 2 }}
      >
        <TextField
          label={t('partnerApps.search')}
          value={queryInput}
          onChange={(event) => setQueryInput(event.target.value)}
          size="small"
          fullWidth
        />
        <Button type="submit">{t('partnerApps.searchAction')}</Button>
      </Box>
      {renderPartnerAppsResult()}
      {moderating && (
        <PartnerModerationDialog
          key={`${moderating.action}:${moderating.app.clientId}`}
          action={moderating.action}
          subject={
            moderating.action === 'suspend' || moderating.action === 'unsuspend'
              ? appLabel(moderating.app)
              : developerLabel(moderating.app)
          }
          email={moderating.app.ownerEmail ?? ''}
          // Suspending one of Boardsesh's own apps stops it for everyone: type its name first.
          confirmName={
            moderating.action === 'suspend' && moderating.app.ownerIsAdmin ? appLabel(moderating.app) : undefined
          }
          onCancel={() => setModerating(null)}
          onConfirm={(input) => moderate(moderating, input)}
        />
      )}
      {signInAgain && (
        <SignInAgainDialog
          fromForm={false}
          returnPath={ADMIN_PARTNER_APPS_PATH}
          body={t('partnerApps.signInAgainBody', { minutes: PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS / 60 })}
          onClose={() => setSignInAgain(false)}
        />
      )}
    </Stack>
  );
}
