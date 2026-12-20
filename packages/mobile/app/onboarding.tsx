import { useCallback, useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { scopedRouter as router } from '../src/lib/routing/scoped-navigation';
import { useTheme as usePaperTheme } from 'react-native-paper';
import { OnboardingPrompt } from '../src/components/onboarding/OnboardingPrompt';
import { OnboardingBoardRoute } from '../src/components/onboarding/OnboardingBoardRoute';
import { OnboardingLinkRoute } from '../src/components/onboarding/OnboardingLinkRoute';
import { LogbookOfferRoute } from '../src/components/logbook-import/LogbookOfferRoute';
import { LogbookPickRoute } from '../src/components/logbook-import/LogbookPickRoute';
import { useLogbookImportOnboardingEnabled } from '../src/lib/logbook-import/logbook-import-flag';
import {
  hrefAfterFramingCard,
  isReplayWalkthrough,
  logbookBeforePickModeFor,
  rowForBoardParam,
} from '../src/lib/onboarding/logbook-before-pick';
import { BoardLookStep } from '../src/components/board-look/BoardLookStep';
import { useTheme } from '../src/providers/theme-provider';
import { useVariantValue } from '../src/theme/variants';
import { useBoardPreviewClimb } from '../src/hooks/use-board-preview-climb';
import { useEffectiveBoardRenderSettings } from '../src/hooks/use-native-climb-render';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';

/**
 * The onboarding route, which hosts the walkthrough (issue #4961). Since #5654
 * the launch gate no longer opens it: a new account with no board gets the
 * board picker in first-board mode instead (`/boards?firstBoard=1`), and this
 * route is what Settings' "Replay" rows open.
 *
 * Three mandatory steps, with optional account linking after the board pick:
 *
 *   `/onboarding`                  the framing card — why a named board matters
 *   `/onboarding?step=board`       pick one, and take it offline while you're here;
 *                                  `brand=` puts that logbook brand's boards first
 *   `/onboarding?step=link`        optionally link that board account; Back declines
 *                                  (only with `logbook-import-onboarding` off)
 *   `/onboarding?step=logbook`     once only: bring your logbook over. The launch gate
 *                                  opens the branded page for a climber with a board
 *   `/onboarding?step=board-look`  the 2.4 "which drawing?" question
 *
 * Behind `logbook-import-onboarding` the logbook question comes BEFORE the board
 * pick, on a brand-agnostic page ("Which app did you log on?"):
 *
 *   `?step=logbook&source=first-board`  a new account's first run: the launch gate
 *                                       opens it when the server has an offer, and
 *                                       it continues to `/boards?firstBoard=1`
 *   `?replay=1`                         Settings' replay: card, then
 *                                       `?step=logbook&replay=1` (a preview that
 *                                       reads and records nothing), then the board step
 *
 * A brand row opens `/import-logbook` with `onboarding=`, which returns to the
 * board pick when the import finishes or closes.
 *
 * They live behind one route so the app keeps a single launch-time interruption
 * rather than growing one per question.
 *
 * The first two steps chain directly. The third does NOT: it stays owned by
 * `BoardLookStepGate`, which refuses to present it unless there is a synced climb
 * to draw and the native renderer probe has answered `true`. That guarantee is
 * what makes a step with no exit safe, and chaining past the gate would throw it
 * away. So the board step leaves to Climbs and the gate takes over from there.
 *
 * Presented as a `transparentModal` over the live tabs (see app/_layout.tsx),
 * with the swipe-to-dismiss gesture disabled. The mandatory steps swallow Android
 * hardware back; optional linking treats Back as a decline. Transparent so UIKit
 * never snapshots the iOS 26 tab bar (hard rule 2 in docs/mobile/mobile-sheets-vs-routes.md),
 * which is why one `OnboardingBacking` paints an opaque page under every step: the
 * live tabs must not show through.
 * The steps are variant-agnostic — this route resolves the palette from the
 * active UI variant (Liquid Glass / HIG vs Material 3) and injects it.
 */
function OnboardingScreen() {
  const { step, source, replay, brand } = useLocalSearchParams<{
    step?: string;
    source?: string;
    replay?: string;
    brand?: string;
  }>();
  const logbookEnabled = useLogbookImportOnboardingEnabled();
  const { systemColors } = useTheme();
  const paperTheme = usePaperTheme();

  // Material reads MD3 roles from the Paper theme; HIG / Liquid Glass reads the
  // iOS-style system colours. Background stays opaque under the reading text in
  // both: no glass behind the copy.
  const { iconColor, bodyColor, backgroundColor } = useVariantValue({
    material: {
      iconColor: paperTheme.colors.primary,
      bodyColor: paperTheme.colors.onSurfaceVariant,
      backgroundColor: paperTheme.colors.background,
    },
    liquidGlass: {
      iconColor: systemColors.accent as string,
      bodyColor: systemColors.secondaryLabel as string,
      backgroundColor: systemColors.background as string,
    },
  });

  // The seen flag is no longer written here. `OnboardingGate` now shows the flow
  // whenever there is no active board, so completion means a board is bound, and
  // `useActivateBoard` records it at the moment of the bind — on every path,
  // including the ones that never come back through this route.
  // On a replay with "Bring your logbook" on, the logbook question comes first.
  const isReplay = isReplayWalkthrough({ replay });
  const continueFromCard = useCallback(() => {
    router.replace(hrefAfterFramingCard({ replay: isReplay, logbookEnabled }));
  }, [isReplay, logbookEnabled]);

  // Every step goes inside the ONE backing below. A new step is a branch here,
  // never an early `return`, which would put it on screen without the backing
  // and let the live Climbs tabs show through whatever it leaves unpainted.
  let stepContent: ReactNode;
  if (step === 'board-look') {
    stepContent = <BoardLookRoute bodyColor={bodyColor} backgroundColor={backgroundColor} />;
  } else if (step === 'logbook') {
    const pickMode = logbookBeforePickModeFor({ source, replay });
    stepContent = pickMode ? (
      <LogbookPickRoute mode={pickMode} backgroundColor={backgroundColor} />
    ) : (
      <LogbookOfferRoute backgroundColor={backgroundColor} />
    );
  } else if (step === 'link') {
    stepContent = <OnboardingLinkRoute iconColor={iconColor} bodyColor={bodyColor} backgroundColor={backgroundColor} />;
  } else if (step === 'board') {
    stepContent = (
      <OnboardingBoardRoute
        bodyColor={bodyColor}
        backgroundColor={backgroundColor}
        preferredRow={rowForBoardParam(brand)}
      />
    );
  } else {
    stepContent = (
      <OnboardingPrompt
        iconColor={iconColor}
        bodyColor={bodyColor}
        backgroundColor={backgroundColor}
        onContinue={continueFromCard}
      />
    );
  }

  return <OnboardingBacking backgroundColor={backgroundColor}>{stepContent}</OnboardingBacking>;
}

/**
 * The opaque page under every step. The route is a `transparentModal`, so the
 * live tabs screen sits right behind it; a step that leaves any part of the
 * screen unpainted (a frame before its data lands) would
 * otherwise show the Climbs list through it. Same job as the player's backstop
 * in app/play.tsx.
 */
function OnboardingBacking({ backgroundColor, children }: { backgroundColor: string; children: ReactNode }) {
  return <View style={[styles.backing, { backgroundColor }]}>{children}</View>;
}

/**
 * The board-look step, plus the data it needs and the exits it takes.
 *
 * Its own component so the hooks that back it (the example-climb query, the
 * renderer capability probe) are only mounted when this step is the one being
 * shown — the first-run framing screen must not pay for them.
 */
function BoardLookRoute({ bodyColor, backgroundColor }: { bodyColor: string; backgroundColor: string }) {
  const { status, preview } = useBoardPreviewClimb();
  const { boardseshRendererAvailable } = useEffectiveBoardRenderSettings();

  // Both exits `dismissTo`, the same verb OnboardingLinkRoute uses. The replay
  // rows that open this walkthrough live in Settings — itself a ROOT destination
  // — so the root stack usually reads `[(tabs), settings, onboarding]`, and
  // `dismissTo` is the only verb that reads right from both there and a cold
  // deep link into the walkthrough: it pops back to the named route when the
  // stack already holds it, and replaces this screen when it doesn't. A
  // `replace` would strand Settings under a second copy of the tabs; a
  // `navigate` would push over a still-mounted walkthrough on the deep-link
  // path, landing Back on the card the climber just left.
  const leave = useCallback(() => {
    router.dismissTo('/(tabs)/climbs');
  }, []);

  const customize = useCallback(() => {
    router.dismissTo('/settings/board-look');
  }, []);

  // Deep-linked here without a board to draw (the gate never does this, but the
  // route is reachable on its own): there is nothing to choose between, so leave
  // rather than show five empty walls.
  useEffect(() => {
    if (status === 'unavailable') {
      leave();
    }
  }, [status, leave]);

  // The one-time "seen" flag is written by BoardLookStep, not here, and the step
  // takes a NON-OPTIONAL `preview` — so the question cannot be burned for a
  // climber who was never shown a card, whatever order these two guards end up
  // in. Keep `preview` required if this is ever refactored; it is the whole
  // guarantee.
  if (!preview) {
    return <View style={{ flex: 1, backgroundColor }} />;
  }

  return (
    <BoardLookStep
      bodyColor={bodyColor}
      backgroundColor={backgroundColor}
      preview={preview}
      boardseshRendererAvailable={boardseshRendererAvailable}
      onSaved={leave}
      onCustomize={customize}
    />
  );
}

const styles = StyleSheet.create({
  backing: {
    flex: 1,
  },
});

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(OnboardingScreen);
