import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import type { LogbookImportOfferEvent } from '@boardsesh/graphql/operations';
import { hapticSelection } from '../../lib/haptics';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import type { ListRowKey } from '../../lib/logbook-import/logbook-import-model';
import {
  claimLogbookOfferShownRecord,
  hasStashedFirstBoardLogbookOffer,
  noteLogbookOfferOpened,
  stashFirstBoardLogbookOffer,
  stashLogbookOffer,
} from '../../lib/logbook-import/logbook-offer-session';
import { LOGBOOK_IMPORT_OFFER_QUERY_KEY, recordLogbookImportOffer } from '../../lib/logbook-import/use-logbook-offer';
import { boardPickHref, importHref, type LogbookBeforePickMode } from '../../lib/onboarding/logbook-before-pick';
import { LogbookPickPage } from './LogbookPickPage';

/**
 * `/onboarding?step=logbook` before the first board pick: "Which app did you
 * log on?". Every way out leads on to the board pick, never straight to Climbs.
 *
 * - `first-run` (`source=first-board`): a new account's real once-only offer.
 *   The launch gate asked and stashed the answer; this page records SHOWN on first
 *   paint and STARTED or DECLINED on the answer, exactly as the branded page
 *   does. Nothing stashed (a link, a reload) or the flag off: on to the picker.
 * - `replay` (`replay=1`): Settings' walkthrough replay, a preview. It reads
 *   nothing and records nothing, so the climber's real offer survives. The
 *   rows still open the real import.
 */
export function LogbookPickRoute({ mode, backgroundColor }: { mode: LogbookBeforePickMode; backgroundColor: string }) {
  const enabled = useLogbookImportOnboardingEnabled();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const recording = mode === 'first-run';
  // Read once: the answer empties the stash on its way out.
  const [offered] = useState(() => recording && hasStashedFirstBoardLogbookOffer());
  const showable = enabled && (!recording || offered);
  const [leaving, setLeaving] = useState(false);
  const answeredRef = useRef(false);

  const go = useCallback((href: Parameters<typeof router.replace>[0]) => {
    setLeaving(true);
    router.replace(href);
  }, []);

  // Nothing to show: straight on to the pick.
  useEffect(() => {
    if (!showable && !answeredRef.current) {
      go(boardPickHref(mode, null));
    }
  }, [showable, mode, go]);

  // SHOWN once per launch, on the first paint. A preview never records. With
  // no brand this page never stands in for the MoonBoard invite, so it leaves
  // the invite's seen flag alone.
  useEffect(() => {
    if (!recording || !showable || !claimLogbookOfferShownRecord()) {
      return;
    }
    noteLogbookOfferOpened();
    recordLogbookImportOffer('SHOWN');
  }, [recording, showable]);

  /** False when this page already answered. Records only in `first-run`. */
  const answer = useCallback(
    (event: LogbookImportOfferEvent): boolean => {
      if (answeredRef.current) {
        return false;
      }
      answeredRef.current = true;
      hapticSelection();
      if (recording) {
        recordLogbookImportOffer(event);
        // Gone for this launch too, whatever reads the stash or the cache next.
        stashFirstBoardLogbookOffer(false);
        stashLogbookOffer(null);
        queryClient.setQueryData(LOGBOOK_IMPORT_OFFER_QUERY_KEY, null);
      }
      return true;
    },
    [recording, queryClient],
  );

  const openImport = useCallback(
    (row: ListRowKey) => {
      if (answer('STARTED')) {
        go(importHref(mode, row));
      }
    },
    [answer, go, mode],
  );
  const notNow = useCallback(() => {
    if (answer('DECLINED')) {
      go(boardPickHref(mode, null));
    }
  }, [answer, go, mode]);

  // Android Back is "Not now" while the page is on screen, and swallowed while it leaves.
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (leaving) {
        return true;
      }
      if (!showable) {
        return false;
      }
      notNow();
      return true;
    });
    return () => subscription.remove();
  }, [isFocused, leaving, showable, notNow]);

  if (!showable || leaving) {
    return <View style={{ flex: 1, backgroundColor }} />;
  }
  return <LogbookPickPage onPressRow={openImport} onNotNow={notNow} />;
}
