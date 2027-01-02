import { PressableSurface } from '../PressableSurface';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { CardActionRow } from '../CardActionRow';
import { useLightbulbControl } from '../ble/use-lightbulb-control';
import { track } from '../../lib/analytics';
import { nowMs } from '../../lib/clock';
import { reportError } from '../../lib/error-reporting';
import type { FirstConnectCardPresentation } from '../../lib/onboarding/first-connect-card-presentation';
import {
  firstConnectAlwaysDrives,
  isConnectStepTreatmentLive,
  shouldShowFirstConnectCard,
} from '../../lib/onboarding/first-connect-decision';
import {
  FIRST_CONNECT_LAUNCH_ID,
  dismissFirstConnectCardForLaunch,
  markFirstConnectNoLights,
  recordFirstConnectCardLaunch,
  useFirstConnectSelector,
  useFirstConnectSnapshot,
} from '../../lib/onboarding/first-connect-store';
import { useHasBeenFocused } from '../../hooks/use-has-been-focused';
import { useSetting } from '../../settings';
import { useFirstConnectCtaEnabled, useWallSwipeToDriveEnabled } from '../../providers/feature-flags-provider';
import { useIsCrewSession } from '../../providers/queue-provider';
import { useTheme } from '../../providers/theme-provider';
import { selectByVariant } from '../../theme/variants/select-by-variant';
import { borderRadius, spacing } from '../../theme/tokens';

type ConnectAttempt = 'idle' | 'connecting' | 'failed';
type FirstRunCardAction = 'connect' | 'no_lights' | 'dismiss' | 'retry';

type FirstConnectCardProps = {
  /** The bound board's name, or null when there is none to show. */
  boardName: string | null;
  /**
   * A board is bound and climbs reach it over Bluetooth: not flagged as having
   * no lights, and not lit by a wall device (`drivesWithoutBluetooth`).
   */
  boardHasLights: boolean;
  /**
   * `connect` (default): Connect and "This wall has no lights". `instruction`:
   * a signed-in climber on a gym board, where Put on board connects by itself,
   * so the card only says how, with ✕ as its one button
   * (`firstConnectCardPresentation`). Visibility and the connect are the same.
   */
  presentation?: FirstConnectCardPresentation;
  /** Layout (margins) from the host list. */
  style?: StyleProp<ViewStyle>;
};

function trackCardAction(action: FirstRunCardAction): void {
  track(SHARED_EVENTS.FirstRunCardAction, { action });
}

/**
 * The connect-step test's Climbs card (#5654, PR 7, treatment only): "Light
 * climbs on {{board}}", with **Connect**, **This wall has no lights** and an X
 * ("Not now").
 *
 * The body follows Always drive the wall (`firstConnectAlwaysDrives`): off (the
 * default) a tap opens a preview, so it names Put on board; on, this phone
 * drives the wall once connected and every climb picked lights, so it says
 * that, except in a crew with In a session too off, where picks stay previews.
 * It never promises a tap lights a climb when it won't.
 *
 * Shown while a board with lights is bound and this phone has never connected,
 * on at most two launches. The X hides it for this launch; "no lights" hides it
 * (and the play-view pill) for good on this phone, without touching the board's
 * `hasLeds`. Connect runs the bulb's own connect (`useLightbulbControl().connect`:
 * Board Connect Tapped with surface `first_connect_card`, the undo toast, the
 * remembered board), so a connect from here is the same connect with a label on
 * it. A cancelled or failed connect keeps the card up with "Try again".
 *
 * Self-gating: renders nothing outside the treatment. Opaque on Liquid Glass
 * (glass stays on the chrome) and tonal on Material.
 */
function FirstConnectCardComponent({ boardName, boardHasLights, presentation, style }: FirstConnectCardProps) {
  const enabled = useFirstConnectCtaEnabled();
  // Only the treatment mounts the body, so every other climber pays for one
  // store read here and none of the Bluetooth and presence subscriptions.
  const treatmentLive = useFirstConnectSelector(({ enrolment, device }) =>
    isConnectStepTreatmentLive({ enrolment, enabled, device }),
  );
  if (!boardHasLights || !treatmentLive) {
    return null;
  }
  return (
    <FirstConnectCardBody
      boardName={boardName}
      boardHasLights={boardHasLights}
      presentation={presentation}
      style={style}
    />
  );
}

/**
 * Whether the card is due on Climbs, from the store alone (no Bluetooth or
 * presence reads), so the list can hold its one-shot tips back while the card
 * has the slot. The card itself also stands down while someone else drives the
 * wall; the tips wait then too, which costs nothing.
 */
export function useFirstConnectCardExpected(boardHasLights: boolean): boolean {
  const enabled = useFirstConnectCtaEnabled();
  // A boolean, not the snapshot: the Climbs list re-renders only when the
  // answer flips, not when the play drawer records a pill day.
  return useFirstConnectSelector(({ device, enrolment, cardDismissedThisLaunch }) =>
    shouldShowFirstConnectCard({
      treatmentLive: isConnectStepTreatmentLive({ enrolment, enabled, device }),
      boardHasLights,
      dismissedThisLaunch: cardDismissedThisLaunch,
      launchId: FIRST_CONNECT_LAUNCH_ID,
      cardLaunchIds: device?.cardLaunchIds ?? [],
      wallFree: true,
    }),
  );
}

function FirstConnectCardBody({ boardName, boardHasLights, presentation = 'connect', style }: FirstConnectCardProps) {
  const { t } = useTranslation('boards');
  const { variant, systemColors, brandColors, m3SurfaceContainers } = useTheme();
  const { device, enrolment, cardDismissedThisLaunch } = useFirstConnectSnapshot();
  const enabled = useFirstConnectCtaEnabled();
  const [alwaysDrive] = useSetting('alwaysDrive');
  const [drivesInSession] = useSetting('putOnBoardDrivesInSession');
  const inSession = useIsCrewSession();
  const swipeToDriveEnabled = useWallSwipeToDriveEnabled();
  const alwaysDrives = firstConnectAlwaysDrives({
    alwaysDrive,
    swipeToDriveEnabled,
    drivesInSession,
    inSession,
  });
  const { bluetooth, pressAction, pending, holderIsAuthoritative, onPress, connect } = useLightbulbControl({
    surface: 'first_connect_card',
  });
  const [attempt, setAttempt] = useState<ConnectAttempt>('idle');
  const mountedRef = useRef(true);
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const treatmentLive = isConnectStepTreatmentLive({ enrolment, enabled, device });
  const visible = shouldShowFirstConnectCard({
    treatmentLive,
    boardHasLights,
    dismissedThisLaunch: cardDismissedThisLaunch,
    launchId: FIRST_CONNECT_LAUNCH_ID,
    cardLaunchIds: device?.cardLaunchIds ?? [],
    wallFree: !holderIsAuthoritative && !(bluetooth?.wallHeldByOtherUser ?? false),
  });

  // Counts this launch against the card's two. A launch it already appeared on
  // keeps it, so recording never hides the card it was recorded for. The iOS tab
  // bar draws Climbs behind Home at launch, so a card counts once Climbs opens.
  const climbsOpened = useHasBeenFocused();
  useEffect(() => {
    if (visible && climbsOpened) {
      void recordFirstConnectCardLaunch(FIRST_CONNECT_LAUNCH_ID);
    }
  }, [visible, climbsOpened]);

  const runConnect = useCallback(
    async (action: 'connect' | 'retry') => {
      trackCardAction(action);
      AccessibilityInfo.announceForAccessibility(
        boardName
          ? t('mobile.firstConnect.card.connecting', { board: boardName })
          : t('mobile.firstConnect.card.connectingNoName'),
      );
      // Anything but a plain connect (a peer took the wall a moment ago) goes
      // through the bulb's own ladder, which knows what to do with it.
      if (!bluetooth || pressAction !== 'connect') {
        onPress();
        return;
      }
      setAttempt('connecting');
      let connected = false;
      try {
        // The bulb's own connect, awaited: it logs Board Connect Tapped with
        // this card as the surface, arms the undo toast and relights the
        // remembered board.
        connected = await connect();
      } catch (error: unknown) {
        reportError(error);
      }
      if (mountedRef.current) {
        setAttempt(connected ? 'idle' : 'failed');
      }
    },
    [bluetooth, pressAction, onPress, connect, boardName, t],
  );
  const handleConnect = useCallback(() => {
    void runConnect(attempt === 'failed' ? 'retry' : 'connect');
  }, [runConnect, attempt]);

  const handleNoLights = useCallback(() => {
    trackCardAction('no_lights');
    track(SHARED_EVENTS.BoardLightsDeclined, { surface: 'climbs_card' });
    void markFirstConnectNoLights(nowMs());
  }, []);

  const handleDismiss = useCallback(() => {
    trackCardAction('dismiss');
    dismissFirstConnectCardForLaunch();
  }, []);

  if (!visible) {
    return null;
  }

  const busy = pending || attempt === 'connecting';
  const surface = selectByVariant(variant, {
    liquidGlass: { backgroundColor: systemColors.secondaryBackground },
    material: { backgroundColor: m3SurfaceContainers.high },
  });
  const title = boardName
    ? t('mobile.firstConnect.card.title', { board: boardName })
    : t('mobile.firstConnect.card.titleNoName');
  const instructionOnly = presentation === 'instruction';
  let body = t('mobile.firstConnect.card.body');
  if (instructionOnly) {
    body = t('mobile.firstConnect.card.bodyGymBoard');
  } else if (alwaysDrives) {
    body = t('mobile.firstConnect.card.bodyAlwaysDrive');
  }

  return (
    <View style={[styles.surface, surface, style]}>
      <View style={styles.header}>
        <Icon name="lightbulb.fill" size={22} color={brandColors.primary} />
        <View style={styles.text}>
          <Text variant="headline" accessibilityRole="header">
            {title}
          </Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {body}
          </Text>
        </View>
        <PressableSurface
          onPress={handleDismiss}
          accessibilityRole="button"
          accessibilityLabel={t('mobile.firstConnect.card.notNow')}
          hitSlop={8}
          style={styles.close}
        >
          <Icon name="close" size={16} color={systemColors.secondaryLabel} />
        </PressableSurface>
      </View>
      {/* Outcome-neutral on purpose: connect() resolves false for a dismissed
          picker, a denied permission and a radio that's off as well as a board
          out of range, so the line gives no distance advice. */}
      {attempt === 'failed' ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} accessibilityLiveRegion="polite">
          {boardName
            ? t('mobile.firstConnect.card.failed', { board: boardName })
            : t('mobile.firstConnect.card.failedNoName')}
        </Text>
      ) : null}
      {/* Both buttons opt out of the container safe area: the card can mount
          while Climbs is scrolled (the wall frees up, or enrolment resolves
          late), and an iOS button host that mounts off screen keeps a ~50pt
          inset on its label. The fix for any list-header button that
          mounts while the list is scrolled. */}
      {instructionOnly ? null : (
        <CardActionRow
          primary={{
            title:
              attempt === 'failed' ? t('mobile.firstConnect.card.tryAgain') : t('mobile.firstConnect.card.connect'),
            variant: 'filled',
            size: 'small',
            icon: 'lightbulb',
            loading: busy,
            disabled: busy,
            onPress: handleConnect,
            ignoreContainerSafeArea: true,
          }}
          secondary={{
            title: t('mobile.firstConnect.card.noLights'),
            variant: 'text',
            size: 'small',
            onPress: handleNoLights,
            ignoreContainerSafeArea: true,
          }}
        />
      )}
    </View>
  );
}

export const FirstConnectCard = memo(FirstConnectCardComponent);

const styles = StyleSheet.create({
  surface: {
    borderRadius: borderRadius.lg,
    padding: spacing[3],
    gap: spacing[2],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  text: {
    flex: 1,
    gap: spacing[1],
  },
  close: {
    padding: spacing[1],
  },
});
