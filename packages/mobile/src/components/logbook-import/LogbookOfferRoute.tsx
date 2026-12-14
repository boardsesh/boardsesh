import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LogbookImportOffer, LogbookImportOfferEvent } from '@boardsesh/graphql/operations';
import { useProfile } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { hapticSelection } from '../../lib/haptics';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { logbookOfferCopy } from '../../lib/logbook-import/logbook-offer-copy';
import { logbookOfferReplacesMoonBoardInvite } from '../../lib/logbook-import/logbook-offer-gate';
import {
  claimLogbookOfferShownRecord,
  noteLogbookOfferOpened,
  stashLogbookOffer,
  stashedLogbookOffer,
} from '../../lib/logbook-import/logbook-offer-session';
import {
  fetchLogbookImportOffer,
  LOGBOOK_IMPORT_OFFER_QUERY_KEY,
  recordLogbookImportOffer,
} from '../../lib/logbook-import/use-logbook-offer';
import { markMoonBoardImportInviteSeen } from '../../lib/moonboard-import/moonboard-import-invite';
import { LogbookOfferPage } from './LogbookOfferPage';

/**
 * `/onboarding?step=logbook`: the once-only "bring your logbook" page, opened
 * by the launch gate or, for a new account, straight after the first board
 * pick (`source=onboarding`, in place of the link step).
 *
 * The opener stashed the offer it read, so this starts from it without
 * asking again. Opened any other way (a link), it asks once. No offer,
 * a failed read or the flag off, and it leaves without a word.
 */
export function LogbookOfferRoute({ backgroundColor }: { backgroundColor: string }) {
  const { source } = useLocalSearchParams<{ source?: string }>();
  const fromFirstBoard = source === 'onboarding';
  const { i18n } = useTranslation();
  const enabled = useLogbookImportOnboardingEnabled();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const { data: profile } = useProfile();
  const userId = profile?.id;
  const { data: activeBoard } = useActiveBoard();
  const activeBoardType = activeBoard?.boardType ?? null;
  const offerQuery = useQuery<LogbookImportOffer | null>({
    queryKey: LOGBOOK_IMPORT_OFFER_QUERY_KEY,
    queryFn: () => fetchLogbookImportOffer(activeBoardType),
    // The opener's read: present, the page never asks at all.
    initialData: () => stashedLogbookOffer() ?? undefined,
    enabled: enabled && activeBoard !== undefined,
    // Never asked twice: after SHOWN the server answers null, which would close the page mid-read.
    staleTime: Infinity,
    retry: false,
  });
  const offer = offerQuery.data;
  // Flag off, a cached offer still shows nothing and records nothing.
  const copy = useMemo(() => (enabled && offer ? logbookOfferCopy(offer) : null), [enabled, offer]);
  const [now] = useState(() => new Date());
  const [leaving, setLeaving] = useState(false);
  const answeredRef = useRef(false);

  const leave = useCallback(() => {
    setLeaving(true);
    if (!fromFirstBoard && router.canGoBack()) {
      router.back();
    } else {
      router.dismissTo('/(tabs)/climbs');
    }
  }, [fromFirstBoard]);

  // Nothing to offer: the flag is off, the read failed or came back empty.
  const nothingToOffer = !enabled || offerQuery.isError || offer === null || (offer !== undefined && copy === null);
  useEffect(() => {
    // An answer empties the cache on its way out; that is not a second exit.
    if (nothingToOffer && !answeredRef.current) {
      leave();
    }
  }, [nothingToOffer, leave]);

  // SHOWN once per launch, on the first paint with an offer. The server keeps it
  // on every install, so this is the "once" (a force-quit still counts).
  useEffect(() => {
    if (copy === null || !claimLogbookOfferShownRecord()) {
      return;
    }
    noteLogbookOfferOpened();
    recordLogbookImportOffer('SHOWN');
    // For a MoonBoard climber this page is the MoonBoard invite.
    if (userId !== undefined && offer && logbookOfferReplacesMoonBoardInvite(offer)) {
      markMoonBoardImportInviteSeen(userId);
    }
  }, [copy, offer, userId]);

  const answer = useCallback(
    (event: LogbookImportOfferEvent): boolean => {
      if (answeredRef.current) {
        return false;
      }
      answeredRef.current = true;
      hapticSelection();
      recordLogbookImportOffer(event);
      // Gone for this launch too, whatever reads the cache next.
      stashLogbookOffer(null);
      queryClient.setQueryData(LOGBOOK_IMPORT_OFFER_QUERY_KEY, null);
      return true;
    },
    [queryClient],
  );

  const openImport = useCallback(
    (board: string | null) => {
      if (!answer('STARTED')) {
        return;
      }
      setLeaving(true);
      router.replace(board ? { pathname: '/import-logbook', params: { board } } : '/import-logbook');
    },
    [answer],
  );

  const bring = useCallback(() => openImport(copy?.brand ?? null), [copy, openImport]);
  const differentBoard = useCallback(() => openImport(null), [openImport]);
  const notNow = useCallback(() => {
    if (answer('DECLINED')) {
      leave();
    }
  }, [answer, leave]);

  // Android Back is "Not now", the same as the link step it replaces, but only
  // while the offer is on screen: Back over the blank wait records nothing, and
  // Back while the page is already leaving is swallowed.
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (leaving) {
        return true;
      }
      if (copy === null) {
        return false;
      }
      notNow();
      return true;
    });
    return () => subscription.remove();
  }, [copy, isFocused, leaving, notNow]);

  if (copy === null || leaving) {
    return <View style={{ flex: 1, backgroundColor }} />;
  }
  return (
    <LogbookOfferPage
      copy={copy}
      locale={i18n.language}
      now={now}
      onBring={bring}
      onNotNow={notNow}
      onDifferentBoard={differentBoard}
    />
  );
}
