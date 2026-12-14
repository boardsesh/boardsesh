// The arrival replay's frame: close leading, Next (Done on the last page)
// trailing and prominent, 3pt segments under the bar, one page below. No
// buttons under the content. Draws what it is given; LogbookArrivalScreen
// owns the data, the page index and the seen write.
import { memo, useEffect } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import type { ArrivalReplayPage } from '../../lib/logbook-import/arrival-replay-model';
import { useTheme } from '../../providers/theme-provider';
import { timingFor } from '../../theme/motion-config';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { SheetTopBar, type SheetTopBarTrailing } from '../SheetTopBar';
import { Text } from '../Text';
import { ArrivalFrost } from './ArrivalFrost';
import { COUNT_FROST_HEIGHT, CountPage, FlashesPage, GoToPage, HardestPage } from './ArrivalPages';
import { PyramidPage } from './ArrivalPyramid';

export type LogbookArrivalStatus = 'loading' | 'error' | 'empty' | 'ready';

export type LogbookArrivalViewProps = {
  status: LogbookArrivalStatus;
  boardType: string;
  brand: string;
  pages: readonly ArrivalReplayPage[];
  pageIndex: number;
  /** Motion on: the count-up, the bars growing, the page rise. Off under Reduce Motion and in captures. */
  animate: boolean;
  onClose: () => void;
  /** Next, or Done on the last page. */
  onNext: () => void;
  onRetry: () => void;
  /** The board pages report when their art has painted (story captures wait on it). */
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
};

const RISE = 12;
const REDUCED_FADE_MS = 150;

/** One 3pt segment per page, filled up to the current one. */
const Segments = memo(function Segments({ count, current }: { count: number; current: number }) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  return (
    <View
      style={styles.segments}
      accessible
      accessibilityLabel={t('mobile.logbookArrival.replay.pageOf', { current: current + 1, total: count })}
    >
      {Array.from({ length: count }, (_, index) => (
        <View
          // Segments are positional: the index is the page.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          style={[
            styles.segment,
            { backgroundColor: index <= current ? systemColors.label : systemColors.tertiaryFill },
          ]}
        />
      ))}
    </View>
  );
});

/** A page comes in with a 12pt rise and a fade; Reduce Motion keeps a 150 ms fade. */
function PageReveal({ animate, children }: { animate: boolean; children: React.ReactNode }) {
  const { motion } = useTheme();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, animate ? timingFor(motion.emphasized) : { duration: REDUCED_FADE_MS });
  }, [animate, motion.emphasized, progress]);
  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: animate ? (1 - progress.value) * RISE : 0 }],
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

function PageBody({
  page,
  boardType,
  brand,
  animate,
  onArtReadinessChange,
}: {
  page: ArrivalReplayPage;
  boardType: string;
  brand: string;
  animate: boolean;
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
}) {
  switch (page.kind) {
    case 'count':
      return <CountPage page={page} brand={brand} animate={animate} />;
    case 'hardest':
      return <HardestPage page={page} boardType={boardType} onArtReadinessChange={onArtReadinessChange} />;
    case 'pyramid':
      return <PyramidPage page={page} animate={animate} />;
    case 'goTo':
      return <GoToPage page={page} boardType={boardType} onArtReadinessChange={onArtReadinessChange} />;
    case 'flashes':
      return <FlashesPage page={page} />;
    default:
      page satisfies never;
      return null;
  }
}

function StatusBody({ status, brand }: { status: Exclude<LogbookArrivalStatus, 'ready'>; brand: string }) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  if (status === 'loading') {
    return (
      <View style={styles.status}>
        <ActivityIndicator />
      </View>
    );
  }
  return (
    <View style={styles.status}>
      <Text variant="body" color={systemColors.secondaryLabel} style={styles.statusText}>
        {status === 'error'
          ? t('mobile.logbookArrival.replay.loadFailed')
          : t('mobile.logbookArrival.replay.nothingYet', { brand })}
      </Text>
    </View>
  );
}

function fadeColor(background: unknown, colorScheme: 'light' | 'dark'): string {
  if (typeof background === 'string') {
    return background;
  }
  return colorScheme === 'dark' ? '#000000' : '#FFFFFF';
}

export const LogbookArrivalView = memo(function LogbookArrivalView({
  status,
  boardType,
  brand,
  pages,
  pageIndex,
  animate,
  onClose,
  onNext,
  onRetry,
  onArtReadinessChange,
}: LogbookArrivalViewProps) {
  const { t } = useTranslation('you');
  const { systemColors, colorScheme } = useTheme();
  const insets = useSafeAreaInsets();
  // A hex, never a PlatformColor: expo-linear-gradient bakes a PlatformColor
  // against the OS trait (see ProgressiveBlur's SOLID_BG_*).
  const fadeTo = fadeColor(systemColors.background, colorScheme);
  const { width } = useWindowDimensions();
  const page = status === 'ready' ? pages[pageIndex] : undefined;
  const lastPage = pageIndex >= pages.length - 1;
  const resolveTrailing = (): SheetTopBarTrailing | undefined => {
    if (page) {
      return {
        label: lastPage ? t('mobile.logbookArrival.replay.done') : t('mobile.logbookArrival.replay.next'),
        onPress: onNext,
        prominent: true,
        kind: 'forward',
      };
    }
    return status === 'error'
      ? { label: t('mobile.logbookArrival.replay.retry'), onPress: onRetry, kind: 'forward' }
      : undefined;
  };
  const frost = page?.kind === 'count' ? page.frostClimb : null;
  return (
    <View style={[styles.root, { backgroundColor: systemColors.background }]} testID="logbook-arrival">
      {page?.kind === 'count' ? (
        <View style={styles.backdrop} pointerEvents="none">
          <ArrivalFrost boardType={boardType} climb={frost} width={width} height={COUNT_FROST_HEIGHT} />
          <LinearGradient colors={['transparent', fadeTo]} style={styles.frostFade} pointerEvents="none" />
        </View>
      ) : null}
      <View style={{ paddingTop: insets.top }}>
        <SheetTopBar title="" leading={{ kind: 'close', onPress: onClose }} trailing={resolveTrailing()} />
        {page ? <Segments count={pages.length} current={pageIndex} /> : null}
      </View>
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[6] }]}
        showsVerticalScrollIndicator={false}
      >
        {page ? (
          <PageReveal key={pageIndex} animate={animate}>
            <PageBody
              page={page}
              boardType={boardType}
              brand={brand}
              animate={animate}
              onArtReadinessChange={onArtReadinessChange}
            />
          </PageReveal>
        ) : (
          <StatusBody status={status === 'ready' ? 'empty' : status} brand={brand} />
        )}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1 },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, height: COUNT_FROST_HEIGHT },
  frostFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 220 },
  segments: { flexDirection: 'row', gap: 4, paddingHorizontal: spacing[4], paddingTop: spacing[1] },
  segment: { flex: 1, height: 3, borderRadius: 1.5 },
  content: { paddingHorizontal: spacing[4] },
  status: { paddingTop: spacing[16], alignItems: 'center' },
  statusText: { textAlign: 'center' },
});
