'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import type { Gym } from '@boardsesh/shared-schema';
import { buildDocsUrl } from '@boardsesh/docs-links';
import { GYM_DELETE_HELP_PATH, gymRemovalOffer } from '@boardsesh/directory-moderation';
import {
  DELETE_GYM,
  GET_GYM_DELETE_STATE,
  type DeleteGymMutationResponse,
  type DeleteGymMutationVariables,
  type GetGymDeleteStateQueryResponse,
  type GetGymDeleteStateQueryVariables,
} from '@boardsesh/graphql/operations/gyms';
import { GymReportProblemHost, ReportGymButton, type GymReportBoard } from '@/app/gym/[gym_slug]/gym-report-problem';
import { useEntityMutation } from '@/app/hooks/use-entity-mutation';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { useLocaleRouter } from '@/app/lib/i18n/use-locale-router';
import { themeTokens } from '@/app/theme/theme-config';
import ConfirmDialog from './confirm-dialog';

const NO_BOARDS: GymReportBoard[] = [];

/**
 * The bottom of Manage → Profile for the gym's owner: Delete gym while nobody
 * else is affected, otherwise Ask us to remove it, which opens Report a
 * problem for the gym (it goes to our team). Nothing for anyone else, or
 * before the server has answered (docs/product/gym-board-governance.md,
 * "Deleting a gym"). The app's gym-edit screen shows the same section
 * (`GymRemovalSection`); both read `gymRemovalOffer`.
 */
export default function GymRemovalSection({ gym, reportsEnabled }: { gym: Gym; reportsEnabled: boolean }) {
  const { t, i18n } = useTranslation('boards');
  const router = useLocaleRouter();
  const { token } = useWsAuthToken();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Read through a ref: the browser token rotates every few minutes, and a key
  // that changed with it would empty the answer and unmount an open dialog.
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);
  const hasToken = Boolean(token);

  const deleteState = useQuery({
    queryKey: ['gymDeleteState', gym.uuid, hasToken],
    queryFn: async () => {
      const client = createGraphQLHttpClient(tokenRef.current);
      const response = await client.request<GetGymDeleteStateQueryResponse, GetGymDeleteStateQueryVariables>(
        GET_GYM_DELETE_STATE,
        { gymUuid: gym.uuid },
      );
      return response.gym ? { canDelete: response.gym.canDelete, deleteBlocker: response.gym.deleteBlocker } : null;
    },
    enabled: hasToken,
    // A backend without the fields yet just leaves the section out.
    retry: false,
  });

  const { execute: deleteGym } = useEntityMutation<DeleteGymMutationResponse, DeleteGymMutationVariables>(DELETE_GYM, {
    successMessage: t('gymDelete.deleted', { gym: gym.name }),
    errorMessage: t('gymDelete.error'),
  });

  // The report dialog skips "Wrong address or details": the owner fixes those here.
  const reportGym = useMemo(
    () => ({
      uuid: gym.uuid,
      name: gym.name,
      slug: gym.slug ?? null,
      listingState: gym.listingState ?? null,
      canClaim: false,
      viewerCanEdit: true,
    }),
    [gym.uuid, gym.name, gym.slug, gym.listingState],
  );

  const handleConfirm = useCallback(async () => {
    setConfirmOpen(false);
    setDeleting(true);
    const deleted = await deleteGym({ gymUuid: gym.uuid });
    if (deleted?.deleteGym) {
      router.push('/gyms');
      return;
    }
    // Someone linked a board or claimed the gym since the page loaded: the
    // fresh answer swaps Delete gym for Ask us to remove it.
    setDeleting(false);
    void deleteState.refetch();
  }, [deleteGym, gym.uuid, router, deleteState]);

  const offer = gymRemovalOffer(deleteState.data);
  if (!offer || (offer.kind === 'ask' && !reportsEnabled)) {
    return null;
  }

  const language = i18n.resolvedLanguage ?? i18n.language;
  const removalHint = () => {
    if (offer.kind === 'delete') {
      return t('gymDelete.deleteHint');
    }
    return offer.blocker === 'OTHER_BOARDS' ? t('gymDelete.blockedOtherBoards') : t('gymDelete.blockedClaimed');
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, alignItems: 'flex-start' }}>
      <Typography variant="h6" sx={{ fontWeight: themeTokens.typography.fontWeight.bold }}>
        {t('gymDelete.section')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {removalHint()}
      </Typography>
      {offer.kind === 'delete' ? (
        <Button
          variant="outlined"
          color="error"
          disabled={deleting}
          onClick={() => setConfirmOpen(true)}
          sx={{ textTransform: 'none', minHeight: 44 }}
        >
          {t('gymDelete.delete')}
        </Button>
      ) : (
        <>
          <ReportGymButton gymUuid={gym.uuid} variant="outlined" label={t('gymDelete.ask')} />
          <GymReportProblemHost gym={reportGym} boards={NO_BOARDS} countAsGymPageCta={false} />
        </>
      )}
      <Link href={buildDocsUrl(GYM_DELETE_HELP_PATH, language)} variant="body2" target="_blank" rel="noopener">
        {t('gymDelete.help')}
      </Link>
      <ConfirmDialog
        open={confirmOpen}
        title={t('gymDelete.confirmTitle', { gym: gym.name })}
        body={t('gymDelete.confirmBody')}
        confirmLabel={t('gymDelete.confirmAction')}
        cancelLabel={t('gymDelete.cancel')}
        onConfirm={() => void handleConfirm()}
        onClose={() => setConfirmOpen(false)}
      />
    </Box>
  );
}
