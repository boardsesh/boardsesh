import { useCallback, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from '../src/components/ActivityIndicator';
import { Button } from '../src/components/Button';
import { Text } from '../src/components/Text';
import { ReferralClaim } from '../src/components/referrals/ReferralClaim';
import { ReferralLink, ReferralAlerts } from '../src/components/referrals/ReferralSettings';
import {
  creatorRows,
  CreatorProgressRow,
  type CreatorRow,
  PersonalProgress,
  ReferralCard,
} from '../src/components/referrals/ReferralProgress';
import { useBottomChromeMetrics } from '../src/hooks/use-bottom-chrome-metrics';
import { useStackScreenOptions } from '../src/hooks/use-stack-screen-options';
import { useProfile } from '../src/lib/graphql/hooks';
import { useEligibility, useInvitation, useReferralDashboard } from '../src/lib/referrals/hooks';
import { useAuth } from '../src/providers/auth-provider';
import { useTheme } from '../src/providers/theme-provider';
import { spacing } from '../src/theme/tokens';

export default function ReferralsScreen() {
  const { t } = useTranslation('referralMobile');
  const screenOptions = useStackScreenOptions();
  const { systemColors } = useTheme();
  const { isAuthenticated } = useAuth();
  const profile = useProfile({ enabled: isAuthenticated });
  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: systemColors.groupedBackground }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Stack.Screen options={{ ...screenOptions, title: t('title'), headerShown: true }} />
      {isAuthenticated && profile.data?.id ? <Dashboard key={profile.data.id} userId={profile.data.id} /> : null}
      {profile.isError && !profile.data ? <Button title={t('retry')} onPress={() => void profile.refetch()} /> : null}
      {profile.isPending ? <ActivityIndicator /> : null}
    </KeyboardAvoidingView>
  );
}

const rowKey = (item: CreatorRow) => item.key;
const rowType = (item: CreatorRow) => item.type;

function Dashboard({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation('referralMobile');
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const dashboard = useReferralDashboard(userId);
  const eligibility = useEligibility(userId);
  const candidate = useInvitation(userId, eligibility.eligible, !!eligibility.data?.dismissed);
  const [refreshing, setRefreshing] = useState(false);

  const deals = dashboard.data?.deals;
  const rows = useMemo(() => creatorRows(deals ?? [], i18n.language), [deals, i18n.language]);
  const renderItem = useCallback<ListRenderItem<CreatorRow>>(({ item }) => <CreatorProgressRow item={item} />, []);

  // A milestone push can return to an already mounted dashboard.
  const { refetch } = dashboard;
  useFocusEffect(
    useCallback(() => {
      void refetch({ cancelRefetch: false });
    }, [refetch]),
  );

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([dashboard.refetch(), eligibility.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <View style={styles.container}>
      <FlashList
        data={rows}
        keyExtractor={rowKey}
        getItemType={rowType}
        renderItem={renderItem}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        refreshing={refreshing}
        onRefresh={refresh}
        contentContainerStyle={{ paddingHorizontal: spacing[4], paddingBottom: scrollBottomPadding + spacing[6] }}
        ListHeaderComponent={
          <View style={styles.section}>
            {eligibility.eligible ? (
              <ReferralCard title={t('who')}>
                <ReferralClaim userId={userId} suggestion={candidate} />
              </ReferralCard>
            ) : null}
            {dashboard.isError || eligibility.isError ? (
              <View style={styles.retry}>
                <Text>{t('failed')}</Text>
                <Button variant="outlined" title={t('retry')} onPress={() => void refresh()} />
              </View>
            ) : null}
            {dashboard.data ? (
              <ReferralLink dashboard={dashboard.data} userId={userId} edit={edit === 'username'} />
            ) : null}
          </View>
        }
        ListFooterComponent={
          <View style={styles.section}>
            {dashboard.data ? (
              <>
                <PersonalProgress dashboard={dashboard.data} />
                {Platform.OS !== 'web' ? <ReferralAlerts dashboard={dashboard.data} userId={userId} /> : null}
              </>
            ) : null}
            {dashboard.isPending ? <ActivityIndicator /> : null}
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  container: { flex: 1, width: '100%', maxWidth: 680, alignSelf: 'center' },
  section: { gap: spacing[4], paddingTop: spacing[4] },
  retry: { gap: spacing[2], alignItems: 'center' },
});
