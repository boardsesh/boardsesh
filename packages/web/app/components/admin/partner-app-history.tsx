'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Typography from '@mui/material/Typography';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import type { AdminPartnerAppHistoryEntry } from '@boardsesh/shared-schema';
import {
  ADMIN_PARTNER_APP_HISTORY,
  type AdminPartnerAppHistoryQueryResponse,
  type AdminPartnerAppHistoryQueryVariables,
} from '@boardsesh/graphql/operations';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

function useEntryLabel() {
  const { t } = useTranslation('admin');
  return (entry: AdminPartnerAppHistoryEntry): string => {
    const actor = entry.actorName || entry.actorUserId;
    switch (entry.action) {
      case 'SUSPENDED':
        return t('partnerApps.history.suspended', { actor });
      case 'UNSUSPENDED':
        return t('partnerApps.history.unsuspended', { actor });
      case 'DEVELOPER_BANNED':
        return t('partnerApps.history.developerBanned', { actor });
      case 'DEVELOPER_UNBANNED':
        return t('partnerApps.history.developerUnbanned', { actor });
      case 'DEVELOPER_EMAIL_VERIFIED':
        return t('partnerApps.history.developerEmailVerified', { actor });
      case 'LIMITS_CHANGED':
        return t('partnerApps.history.limitsChanged', {
          actor,
          previousActive: entry.previousMaxActiveConnections,
          active: entry.maxActiveConnections,
          previousDaily: entry.previousMaxNewConnectionsPerDay,
          daily: entry.maxNewConnectionsPerDay,
        });
    }
  };
}

/**
 * One app's moderation record, newest first: its suspensions, limit changes and
 * its developer's bans. Loaded when the admin opens it, and again when
 * `version` changes while it is open, so an action just taken shows up.
 */
export default function PartnerAppHistory({
  clientId,
  appName,
  token,
  version,
}: {
  clientId: string;
  /** Names the section for screen readers: every row has one. */
  appName: string;
  token: string;
  version: number;
}) {
  const { t } = useTranslation('admin');
  const label = useEntryLabel();
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<AdminPartnerAppHistoryEntry[] | null>(null);
  const [error, setError] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    setError(false);
    try {
      const result = await createGraphQLHttpClient(token).request<
        AdminPartnerAppHistoryQueryResponse,
        AdminPartnerAppHistoryQueryVariables
      >(ADMIN_PARTNER_APP_HISTORY, { clientId });
      if (current === generation.current) {
        setEntries(result.adminPartnerAppHistory);
      }
    } catch {
      if (current === generation.current) {
        setError(true);
      }
    }
  }, [clientId, token]);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    void load();
    return () => {
      generation.current += 1;
    };
  }, [expanded, load, version]);

  const renderHistoryResult = () => {
    if (error) {
      return (
        <Alert severity="error" action={<Button onClick={() => void load()}>{t('partnerApps.retry')}</Button>}>
          {t('partnerApps.history.loadError')}
        </Alert>
      );
    }
    if (entries === null) {
      return <CircularProgress size={24} aria-label={t('partnerApps.history.loading')} />;
    }
    if (entries.length === 0) {
      return (
        <Typography variant="body2" color="text.secondary">
          {t('partnerApps.history.empty')}
        </Typography>
      );
    }
    return (
      <List dense disablePadding>
        {entries.map((entry) => (
          <ListItem key={entry.id} disableGutters>
            <ListItemText
              primary={label(entry)}
              secondary={
                entry.reason
                  ? t('partnerApps.history.whenWithReason', {
                      date: new Date(entry.createdAt).toLocaleString(),
                      reason: entry.reason,
                    })
                  : new Date(entry.createdAt).toLocaleString()
              }
              slotProps={{
                secondary: {
                  sx: {
                    overflowWrap: 'anywhere',
                  },
                },
              }}
            />
          </ListItem>
        ))}
      </List>
    );
  };
  return (
    <Accordion
      expanded={expanded}
      onChange={(_, next) => setExpanded(next)}
      disableGutters
      elevation={0}
      slotProps={{ transition: { unmountOnExit: true } }}
      sx={{ bgcolor: 'transparent', '&::before': { display: 'none' } }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreOutlined />}
        aria-label={t('partnerApps.history.titleFor', { name: appName })}
        sx={{ px: 0, minHeight: 44 }}
      >
        <Typography variant="body2">{t('partnerApps.history.title')}</Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ px: 0 }}>{renderHistoryResult()}</AccordionDetails>
    </Accordion>
  );
}
