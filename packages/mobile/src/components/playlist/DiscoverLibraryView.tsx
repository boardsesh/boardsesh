import type { ReactNode } from 'react';
import { View, RefreshControl, ScrollView, StyleSheet, type ScrollViewProps } from 'react-native';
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
import { SectionHeader } from '../SectionHeader';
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
  /** The shelves, already in the climber's order (Settings › Discover) with hidden ones left out. */
  sections?: ReactNode;
  /** After the shelves: the link to Settings › Discover. */
  footer?: ReactNode;
  chrome?: ReactNode;
  createAction?: ReactNode;
  overlays?: ReactNode;
};

export type DiscoverSavedGridProps = {
  /** The grid's cells, two to a row. Each wraps itself in `discoverGridItemStyle`. */
  children: ReactNode;
  onSeeAll?: () => void;
  /** "4 more saved on other boards": playlists the scope leaves out. 0 hides the link. */
  otherBoardsCount: number;
  onOpenOtherBoards: () => void;
};

/** The Saved grid at the top of Discover, with the link to what's saved on other boards. */
export function DiscoverSavedGrid({ children, onSeeAll, otherBoardsCount, onOpenOtherBoards }: DiscoverSavedGridProps) {
  const { t } = useTranslation('playlists');
  return (
    <View style={styles.section} testID="discover-saved">
      <SectionHeader
        title={t('library.sections.saved')}
        actionLabel={onSeeAll ? t('library.allPlaylists.seeAll') : undefined}
        onActionPress={onSeeAll}
      />
      <View style={styles.grid}>{children}</View>
      {otherBoardsCount > 0 ? (
        <View style={styles.savedFooter}>
          <TextAction
            label={t('library.savedOtherBoards', { count: otherBoardsCount })}
            onPress={onOpenOtherBoards}
            chevron
            reach="down"
          />
        </View>
      ) : null}
    </View>
  );
}

/** One cell of the Saved grid. */
export const discoverGridItemStyle = StyleSheet.create({ item: { width: '50%', paddingEnd: spacing[3] } }).item;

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
  effectiveOffline,
  onRetry,
  onCreate,
  sections,
  footer,
  chrome,
  createAction,
  overlays,
}: DiscoverLibraryViewProps) {
  const { t } = useTranslation('playlists');
  const { systemColors, brandColors } = useTheme();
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
  section: {
    marginTop: spacing[2],
    marginBottom: spacing[2],
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: spacing[4],
    rowGap: spacing[4],
  },
  savedFooter: {
    flexDirection: 'row',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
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
