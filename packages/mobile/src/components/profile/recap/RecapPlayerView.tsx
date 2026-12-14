import type { RecapPage } from '@boardsesh/profile-stats';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useMemo, useRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { springs } from '../../../theme/animations';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { PressableSurface } from '../../PressableSurface';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import type { TopSendCardItem, TopSendThumbnail } from '../TopSendsShelf';
import { RecapClosingFooter, type RecapShareControls } from './RecapClosingFooter';
import { RecapClosingPage, RecapGradesPage, RecapTopClimbPage } from './RecapClimbPages';
import { recapColors } from './recap-palette';
import { recapPageSummary, type RecapFormat } from './recap-page-text';
import { RecapProgressBar } from './RecapProgressBar';
import { RecapSessionsPage, RecapTitlePage, RecapWeeksPage } from './RecapStoryPages';
import { useRecapPageEnter } from './use-recap-page-enter';
import type { RecapPlayer } from './use-recap-player';

export type RecapPlayerViewProps = {
  pages: readonly RecapPage[];
  /** "Your December recap": the story's name for VoiceOver. */
  title: string;
  player: RecapPlayer;
  format: RecapFormat;
  /** The top send with what its board art needs. */
  art: TopSendCardItem | null;
  Thumbnail?: TopSendThumbnail;
  reduceMotion: boolean;
  /** VoiceOver or TalkBack: pages move on only when asked, and the bars stay still. */
  screenReader: boolean;
  /** Null when this recap cannot be shared (a "so far" recap). */
  share: RecapShareControls | null;
  /** The profile is private: the image holds sends only its owner sees. */
  isPrivate: boolean;
  onClose: () => void;
};

// A tap on the left third goes back, anywhere else moves on, as in every story player.
const BACK_ZONE = 0.3;
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 900;
const ICON_BUTTON = 44;

function RecapIconButton({
  icon,
  label,
  onPress,
  busy = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <PressableSurface
      onPress={onPress}
      disabled={busy}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={busy ? { busy: true, disabled: true } : undefined}
      style={styles.iconButton}
    >
      {busy ? (
        <ActivityIndicator color={recapColors.label} />
      ) : (
        <Icon name={icon} size={18} weight="semibold" color={recapColors.label} maxFontSizeMultiplier={1} />
      )}
    </PressableSurface>
  );
}

/**
 * The monthly recap as a story: tap right for the next page, left for the one before, hold to
 * pause, pull down or Close to leave. Dark whatever the app's appearance. Props only; the
 * connected `ProfileRecapPlayer` and the stories feed it.
 */
export const RecapPlayerView = memo(function RecapPlayerView({
  pages,
  title,
  player,
  format,
  art,
  Thumbnail = ClimbListThumbnail,
  reduceMotion,
  screenReader,
  share,
  isPrivate,
  onClose,
}: RecapPlayerViewProps) {
  const insets = useSafeAreaInsets();
  const { t } = format;
  const { state, clock, next, back, hold, release } = player;
  const page = pages[state.index];
  const enterStyle = useRecapPageEnter(state.index, reduceMotion);

  const width = useRef(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    width.current = event.nativeEvent.layout.width;
  }, []);
  const onTap = useCallback((x: number) => (x < width.current * BACK_ZONE ? back() : next()), [back, next]);

  const dragY = useSharedValue(0);
  const gesture = useMemo(() => {
    const tap = Gesture.Tap()
      .maxDuration(250)
      .onEnd((event, success) => {
        if (success) {
          runOnJS(onTap)(event.x);
        }
      });
    const press = Gesture.LongPress()
      .minDuration(220)
      .onStart(() => runOnJS(hold)())
      .onFinalize(() => runOnJS(release)());
    const pull = Gesture.Pan()
      .activeOffsetY(12)
      .failOffsetX([-24, 24])
      .onUpdate((event) => {
        dragY.value = Math.max(0, event.translationY);
      })
      .onEnd((event) => {
        if (event.translationY > DISMISS_DISTANCE || event.velocityY > DISMISS_VELOCITY) {
          runOnJS(onClose)();
        } else {
          dragY.value = withSpring(0, springs.interactive);
        }
      });
    return Gesture.Race(pull, Gesture.Exclusive(press, tap));
  }, [onTap, hold, release, onClose, dragY]);
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.value }] }));

  const pageLabel = t('mobile.profileSummary.recap.page', { index: state.index + 1, total: pages.length });
  const summary = page ? recapPageSummary(page, page.kind === 'topClimb' ? art : null, format) : '';
  const onAccessibilityAction = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) => {
      if (nativeEvent.actionName === 'increment' || nativeEvent.actionName === 'next') {
        next();
      } else if (nativeEvent.actionName === 'decrement' || nativeEvent.actionName === 'previous') {
        back();
      }
    },
    [next, back],
  );
  const accessibilityActions = useMemo(
    () => [
      { name: 'increment' },
      { name: 'decrement' },
      { name: 'next', label: t('mobile.profileSummary.recap.next') },
      { name: 'previous', label: t('mobile.profileSummary.recap.previous') },
    ],
    [t],
  );

  let content: ReactNode = null;
  if (page?.kind === 'sends') {
    content = <RecapTitlePage page={page} format={format} />;
  } else if (page?.kind === 'sessions') {
    content = <RecapSessionsPage page={page} format={format} />;
  } else if (page?.kind === 'weeks') {
    content = <RecapWeeksPage page={page} format={format} />;
  } else if (page?.kind === 'topClimb') {
    content = <RecapTopClimbPage page={page} art={art} Thumbnail={Thumbnail} format={format} />;
  } else if (page?.kind === 'grades') {
    content = <RecapGradesPage page={page} format={format} />;
  } else if (page?.kind === 'share') {
    content = <RecapClosingPage page={page} format={format} />;
  }

  return (
    <View style={styles.root} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      {/* Background only: the wash never reaches the board art lower down. */}
      <LinearGradient
        pointerEvents="none"
        colors={[recapColors.wash, recapColors.washClear]}
        locations={[0, 0.55]}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View style={[styles.fill, dragStyle]}>
        <View style={[styles.topBar, { paddingTop: insets.top + spacing[2] }]}>
          <RecapProgressBar
            pageCount={pages.length}
            index={state.index}
            clock={clock}
            staticBars={reduceMotion || screenReader}
          />
          <View style={styles.topRow}>
            <RecapIconButton icon="close" label={t('mobile.profileSummary.recap.close')} onPress={onClose} />
            {share?.available ? (
              <RecapIconButton
                icon="share"
                label={t('mobile.profileSummary.recap.shareA11y')}
                onPress={share.onShare}
                busy={share.sharing}
              />
            ) : null}
          </View>
        </View>
        <GestureDetector gesture={gesture}>
          <View
            style={styles.fill}
            onLayout={onLayout}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={title}
            accessibilityValue={{ text: `${pageLabel}. ${summary}` }}
            accessibilityActions={accessibilityActions}
            onAccessibilityAction={onAccessibilityAction}
          >
            <Animated.View style={[styles.fill, enterStyle]}>{content}</Animated.View>
          </View>
        </GestureDetector>
        {page?.kind === 'share' ? <RecapClosingFooter share={share} isPrivate={isPrivate} format={format} /> : null}
        <View style={{ height: Math.max(insets.bottom, spacing[4]) }} />
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: recapColors.ground },
  fill: { flex: 1 },
  topBar: { paddingHorizontal: spacing[3], gap: spacing[2] },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  iconButton: {
    width: ICON_BUTTON,
    height: ICON_BUTTON,
    borderRadius: ICON_BUTTON / 2,
    backgroundColor: recapColors.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
