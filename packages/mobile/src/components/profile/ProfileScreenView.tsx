import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { OfflineStateView } from '../OfflineStateView';
import { PROFILE_HERO_TOP_BLEED } from './ProfileHeroView';
import { ProfileSummaryContent, type ProfileSummaryContentProps } from './ProfileSummaryContent';
import { ProfileSummarySkeleton } from './ProfileSummarySkeleton';
import type { ProfileScopeMenuModel } from './use-profile-scope-menu';

/** What the page under the hero has to show. */
export type ProfileScreenBody =
  /** First open with nothing kept or loaded. */
  | { kind: 'loading' }
  /**
   * This scope has no answer and cannot get one now: no signal, our server down, Offline mode or
   * a failed request. The scope capsule stays, so the climber can go back to a scope that loads.
   */
  | {
      kind: 'blocked';
      reason: OfflineQueryReason;
      effectiveOffline: boolean;
      onRetry?: () => void;
      scopeMenu: ProfileScopeMenuModel | null;
    }
  | { kind: 'ready'; content: Omit<ProfileSummaryContentProps, 'topInset' | 'bottomInset' | 'nativeRootHeader'> };

export type ProfileScreenViewProps = {
  body: ProfileScreenBody;
  /** The `error` placard's title. */
  errorTitle: string;
  topInset: number;
  bottomInset: number;
  nativeRootHeader: boolean;
};

const SCOPE_MENU_MAX_WIDTH = 300;

/** The one-scroll Profile's body, props only: stories render every state through it. */
export const ProfileScreenView = memo(function ProfileScreenView({
  body,
  errorTitle,
  topInset,
  bottomInset,
  nativeRootHeader,
}: ProfileScreenViewProps) {
  if (body.kind === 'loading') {
    return <ProfileSummarySkeleton topInset={topInset} nativeRootHeader={nativeRootHeader} />;
  }
  if (body.kind === 'blocked') {
    // The placard sits in the scroll content right under the capsule, as on Home and Discover. A
    // full-height centred box here would sit under the automatic large-title inset and drop the
    // placard into the lower half of the screen.
    return (
      <ScrollView
        contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
        contentContainerStyle={{ paddingTop: topInset, paddingBottom: bottomInset }}
        testID="profile-summary-blocked"
      >
        {body.scopeMenu ? (
          <View style={styles.scopeRow}>
            <AppMenu
              label={body.scopeMenu.label}
              accessibilityLabel={body.scopeMenu.accessibilityLabel}
              actions={body.scopeMenu.actions}
              onSelectIndex={body.scopeMenu.onSelectIndex}
              maxWidth={SCOPE_MENU_MAX_WIDTH}
            />
          </View>
        ) : null}
        <OfflineStateView
          effectiveOffline={body.effectiveOffline}
          reason={body.reason}
          errorTitle={errorTitle}
          onRetry={body.onRetry}
        />
      </ScrollView>
    );
  }
  return (
    <ProfileSummaryContent
      topBleed={PROFILE_HERO_TOP_BLEED}
      {...body.content}
      topInset={topInset}
      bottomInset={bottomInset}
      nativeRootHeader={nativeRootHeader}
    />
  );
});

const styles = StyleSheet.create({
  scopeRow: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
  },
});
