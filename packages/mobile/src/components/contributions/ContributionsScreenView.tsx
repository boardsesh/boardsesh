// Screen A, "Your points" (plan 3.3): a pushed route with a large title on
// Liquid Glass, the standing header, then the history month by month. A
// FlashList that asks for one page per end-reach. Renders what it is given:
// the container (ContributionsScreen) owns auth, queries and navigation, and
// stories pass fixture models.

import { FlashList, type FlashListProps, type FlashListRef } from '@shopify/flash-list';
import { Stack, type NativeStackNavigationOptions } from 'expo-router';
import { memo, useCallback, useMemo, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { ChromeIconButton } from '../ChromeIconButton';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { ShelfHeader } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import { ContributionGroupRow, type ContributionGroupRowProps } from './ContributionGroupRow';
import { ContributionsEmptyState } from './ContributionsEmptyState';
import { ContributionsHeader } from './ContributionsHeader';
import type { ContributionRowModel } from './contribution-row-model';
import type { ContributionListRow, ContributionsBody } from './contributions-view-model';
import { HowPointsWorkSheet } from './HowPointsWorkSheet';

export type ContributionsScreenViewProps = {
  body: ContributionsBody;
  explainerVisible: boolean;
  onOpenExplainer: () => void;
  onCloseExplainer: () => void;
  onExplainerPresented?: () => void;
  onRetry: () => void;
  onSignIn: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  onEndReached?: () => void;
  fetchingNextPage?: boolean;
  onOpenClimb?: (row: ContributionRowModel) => void;
  paddingBottom: number;
  onArtDisplayed?: (climbUuid: string) => void;
  renderPoints?: ContributionGroupRowProps['renderPoints'];
  listRef?: RefObject<FlashListRef<ContributionListRow> | null>;
  onLoad?: FlashListProps<ContributionListRow>['onLoad'];
};

export function ContributionsScreenView({
  body,
  explainerVisible,
  onOpenExplainer,
  onCloseExplainer,
  onExplainerPresented,
  onRetry,
  onSignIn,
  onRefresh,
  refreshing = false,
  onEndReached,
  fetchingNextPage = false,
  onOpenClimb,
  paddingBottom,
  onArtDisplayed,
  renderPoints,
  listRef,
  onLoad,
}: ContributionsScreenViewProps) {
  const { t } = useTranslation('contributions');
  const { systemColors, brandColors } = useTheme();
  const stackOptions = useStackScreenOptions();
  const largeTitle = useNativeRootHeader();
  const title = t('screen.title');
  const explainLabel = t('screen.explainA11y');
  const headerRight = useCallback(
    () => (
      <ChromeIconButton
        icon="info"
        role="action"
        appearance="bare"
        onPress={onOpenExplainer}
        accessibilityLabel={explainLabel}
      />
    ),
    [onOpenExplainer, explainLabel],
  );
  const options = useMemo(
    (): NativeStackNavigationOptions => ({
      ...stackOptions,
      headerShown: true,
      title,
      headerLargeTitle: largeTitle,
      headerLargeTitleShadowVisible: false,
      headerLargeTitleStyle: { color: systemColors.label as string },
      headerRight,
    }),
    [stackOptions, title, largeTitle, systemColors.label, headerRight],
  );

  const renderItem = useCallback(
    ({ item }: { item: ContributionListRow }) =>
      item.type === 'month' ? (
        <MonthHeading title={item.title} caption={item.caption} />
      ) : (
        <ContributionGroupRow
          row={item.row}
          position={item.position}
          onOpen={onOpenClimb}
          onArtDisplayed={onArtDisplayed}
          renderPoints={renderPoints}
        />
      ),
    [onOpenClimb, onArtDisplayed, renderPoints],
  );
  const contentStyle = useMemo(() => ({ paddingBottom }), [paddingBottom]);

  const renderPlacard = (): ReactNode => {
    switch (body.kind) {
      case 'loading':
        return (
          <View style={styles.centered}>
            <ActivityIndicator size="large" />
          </View>
        );
      case 'blocked':
        return <OfflineState reason={body.reason} onRetry={onRetry} />;
      case 'signedOut':
        return (
          <EmptyState
            size="screen"
            icon="person"
            title={t('screen.signedOutTitle')}
            actions={<TextAction label={t('common:header.signIn')} onPress={onSignIn} />}
          />
        );
      default:
        return null;
    }
  };

  const renderBody = () => {
    if (body.kind !== 'empty' && body.kind !== 'history') {
      return renderPlacard();
    }
    const header = body.kind === 'history' ? body.header : null;
    return (
      <FlashList
        ref={listRef}
        testID="contributions-list"
        data={body.kind === 'history' ? body.rows : EMPTY_ROWS}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        ListHeaderComponent={header ? <ContributionsHeader model={header} /> : null}
        ListEmptyComponent={
          body.kind === 'empty' ? (
            <ContributionsEmptyState leadLine={body.leadLine} onExplain={onOpenExplainer} />
          ) : null
        }
        ListFooterComponent={
          fetchingNextPage ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" />
            </View>
          ) : null
        }
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        onLoad={onLoad}
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
          ) : undefined
        }
      />
    );
  };

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.groupedBackground }]} testID="contributions-screen">
      <Stack.Screen options={options} />
      {renderBody()}
      <HowPointsWorkSheet visible={explainerVisible} onClose={onCloseExplainer} onPresented={onExplainerPresented} />
    </View>
  );
}

const EMPTY_ROWS: ContributionListRow[] = [];

const MonthHeading = memo(function MonthHeading({ title, caption }: { title: string; caption: string | null }) {
  return (
    <View style={styles.month}>
      <ShelfHeader title={title} caption={caption ?? undefined} />
    </View>
  );
});

function keyExtractor(row: ContributionListRow) {
  return row.key;
}

// Headings and rows recycle in their own pools; rows with board art apart from glyph rows.
function getItemType(row: ContributionListRow) {
  if (row.type === 'month') {
    return 'month';
  }
  return row.row.art.kind === 'climb' ? 'row-climb' : 'row-glyph';
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingVertical: spacing[5], alignItems: 'center' },
  month: { paddingTop: spacing[6], paddingBottom: spacing[2] },
});
