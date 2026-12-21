import { useCallback, useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompSetup, CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { useCompSetup, useCompSetupActions } from '../../lib/comps/use-comp-setup';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { extractGraphqlMessage } from '../../lib/graphql/extract-error-message';
import { useGymRouteStack } from '../gym-page/use-gym-route-stack';
import { compSetupHref, type CompSetupParams, type CompSetupScreen } from './comp-setup-route';

type RouteParams = { [Name in keyof CompSetupParams]?: string };

function single(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.length > 0 ? first : undefined;
}

/**
 * What every comp setup screen starts from: its route params, the comp's staff
 * view, the setup writes, a way to open the next screen in the same stack, and
 * one inline error slot for the last write that failed (the server's message,
 * or a generic one).
 */
export function useCompSetupScreen() {
  const raw = useLocalSearchParams<RouteParams>();
  const params = useMemo<CompSetupParams>(
    () => ({
      gymUuid: single(raw.gymUuid),
      compUuid: single(raw.compUuid),
      categoryUuid: single(raw.categoryUuid),
      divisionUuid: single(raw.divisionUuid),
      rungUuid: single(raw.rungUuid),
      entrantUuid: single(raw.entrantUuid),
      playlistUuid: single(raw.playlistUuid),
      mode: single(raw.mode) === 'spare' ? 'spare' : 'import',
    }),
    [
      raw.gymUuid,
      raw.compUuid,
      raw.categoryUuid,
      raw.divisionUuid,
      raw.rungUuid,
      raw.entrantUuid,
      raw.playlistUuid,
      raw.mode,
    ],
  );
  const enabled = useGymCompsEnabled();
  const query = useCompSetup(params.compUuid, { enabled });
  const setup: CompSetup | null = query.data ?? null;
  const category: CompSetupCategory | null =
    setup?.categories.find((candidate) => candidate.uuid === params.categoryUuid) ?? null;
  const isHost = setup?.viewerRole === 'host';
  // The server refuses every setup write once a comp is cancelled, so the
  // screens offer none: `compOpen` gates judge writes, `canHost` host writes.
  const compOpen = setup !== null && setup.status !== 'cancelled';
  const canHost = isHost && compOpen;

  const router = useRouter();
  const stack = useGymRouteStack();
  const open = useCallback(
    (screen: CompSetupScreen, extra: CompSetupParams = {}) =>
      router.push(compSetupHref(screen, { compUuid: params.compUuid, ...extra }, stack)),
    [router, params.compUuid, stack],
  );

  const actions = useCompSetupActions();
  const { t } = useTranslation('comps');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const reportError = useCallback(
    (error: unknown) => setErrorMessage(extractGraphqlMessage(error) ?? t('errors.generic')),
    [t],
  );
  const clearError = useCallback(() => setErrorMessage(null), []);

  return {
    params,
    enabled,
    query,
    setup,
    category,
    isHost,
    compOpen,
    canHost,
    router,
    stack,
    open,
    actions,
    errorMessage,
    reportError,
    clearError,
    setErrorMessage,
  };
}
