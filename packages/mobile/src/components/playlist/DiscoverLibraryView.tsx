import { useCallback, useRef, type ReactNode } from 'react';
import {
  View,
  RefreshControl,
  ScrollView,
  StyleSheet,
  type ScrollViewInstance,
  type ScrollViewProps,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { ReadableColumn } from '../ReadableColumn';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ScreenTitle } from '../ScreenTitle';
import { Icon } from '../Icon';
import { ActivityIndicator } from '../ActivityIndicator';
import { OfflineStateView } from '../OfflineStateView';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { TextAction } from '../TextAction';
import { useTheme } from '../../providers/theme-provider';
import type { ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import { spacing } from '../../theme/tokens';

export type DiscoverLibraryViewProps = {
  nativeRootHeader: boolean;
  chromeHeight: number;
  bottomInset: number;
  scrollEdge?: ScrollEdgeBackdrop;
  onScroll?: ScrollViewProps['onScroll'];
  refreshing: boolean;
  onRefresh: () => void;
  showSignInPrompt: boolean;
  onSignIn: () => void;
  emptyState: 'none' | 'empty' | 'error' | 'offline' | 'loading';
  offlineReason: OfflineQueryReason;
  effectiveOffline: boolean;
  onRetry: () => void;
  onCreate: () => void;
  /**
   * The first content row: the scope capsule (#8387). It scrolls away with the
   * shelves instead of floating over them, and draws nothing over content.
   */
  controlRow?: ReactNode;
  /** The shelves, already in the climber's order (Settings › Discover) with hidden ones left out. */
  sections?: ReactNode;
  /** After the shelves: the link to Settings › Discover. */
  footer?: ReactNode;
  chrome?: ReactNode;
  createAction?: ReactNode;
  overlays?: ReactNode;
  /** Where the shelves start scrolled to, in points: the story captures use it for a scrolled shot. */
  initialScrollY?: number;
};

/** Shared library layout; its owner supplies the bounded shelves and live actions. */
export function DiscoverLibraryView({
  nativeRootHeader,
  chromeHeight,
  bottomInset,
  scrollEdge,
  onScroll,
  refreshing,
  onRefresh,
  showSignInPrompt,
  onSignIn,
  emptyState,
  offlineReason,
  initialScrollY,
  effectiveOffline,
  onRetry,
  onCreate,
  controlRow,
  sections,
  footer,
  chrome,
  createAction,
  overlays,
}: DiscoverLibraryViewProps) {
  const { t } = useTranslation('playlists');
  const { systemColors, brandColors } = useTheme();
  // A story's scrolled capture: once the shelves are tall enough, jump to the offset, once.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrolledTo = useRef(false);
  const handleContentSize = useCallback(
    (_width: number, height: number) => {
      if (!initialScrollY || scrolledTo.current || height < initialScrollY) {
        return;
      }
      scrolledTo.current = true;
      scrollRef.current?.scrollTo({ y: initialScrollY, animated: false });
    },
    [initialScrollY],
  );
  return (
    <View style={styles.flex}>
      <ReadableColumn style={styles.flex}>
        <ScrollView
          style={styles.flex}
          contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
          contentContainerStyle={{ paddingTop: chromeHeight, paddingBottom: bottomInset + spacing[6] }}
          scrollIndicatorInsets={{ top: chromeHeight }}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          ref={initialScrollY ? scrollRef : undefined}
          onContentSizeChange={initialScrollY ? handleContentSize : undefined}
          {...scrollEdge?.listProps}
          onScroll={onScroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={brandColors.primary}
              progressViewOffset={chromeHeight}
            />
          }
        >
          {!nativeRootHeader && <ScreenTitle style={styles.screenTitle}>{t('bottomTabBar.discover')}</ScreenTitle>}
          {controlRow ? <View style={styles.controlRow}>{controlRow}</View> : null}
          {showSignInPrompt ? (
            <PressableSurface
              style={[styles.signInBanner, { borderColor: systemColors.separator }]}
              onPress={onSignIn}
              accessibilityRole="button"
            >
              <Icon name="person" size={26} color={systemColors.secondaryLabel} />
              <View style={styles.signInText}>
                <Text emphasized variant="subheadline">
                  {t('library.signInBanner.title')}
                </Text>
                <Text tone="secondary" variant="caption1">
                  {t('library.signInBanner.description')}
                </Text>
              </View>
              <Text emphasized variant="subheadline" color={systemColors.accent}>
                {t('library.signInBanner.cta')}
              </Text>
            </PressableSurface>
          ) : null}
          {sections}
          {emptyState === 'error' ? (
            <EmptyState
              size="section"
              style={{ paddingTop: spacing[10] * 2 }}
              icon="error"
              title={t('library.errors.loadTitle')}
              body={t('library.errors.loadDescription')}
              actions={<TextAction label={t('library.errors.tryAgain')} onPress={onRetry} />}
            />
          ) : null}
          {emptyState === 'offline' ? (
            <OfflineStateView reason={offlineReason} effectiveOffline={effectiveOffline} />
          ) : null}
          {emptyState === 'empty' ? (
            <EmptyState
              size="section"
              style={{ paddingTop: spacing[10] * 2 }}
              icon="playlist"
              title={t('library.empty.title')}
              body={t('library.empty.description')}
              actions={<Button title={t('library.empty.createCta')} icon="plus" onPress={onCreate} />}
            />
          ) : null}
          {emptyState === 'loading' ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" />
            </View>
          ) : null}
          {footer}
        </ScrollView>
      </ReadableColumn>
      {chrome}
      {createAction}
      {overlays}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    minHeight: 0,
  },
  // Material create FAB: bottom-trailing, the list scrolls under it; the host sets
  // `bottom` from the variant-correct floating-control offset (clears tab bar +
  // queue accessory).
  createFab: {
    position: 'absolute',
    right: spacing[4],
  },
  screenTitle: {
    paddingHorizontal: spacing[4],
    paddingTop: 0,
    paddingBottom: spacing[2],
  },
  controlRow: {
    paddingTop: spacing[1],
  },
  signInBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginHorizontal: spacing[4],
    marginTop: spacing[3],
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[4],
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  signInText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  loadingContainer: {
    paddingTop: spacing[10] * 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
