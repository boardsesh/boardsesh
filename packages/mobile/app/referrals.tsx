import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from '../src/components/ActivityIndicator';
import { Button } from '../src/components/Button';
import { Text } from '../src/components/Text';
import { ReferralClaim } from '../src/components/referrals/ReferralClaim';
import { ReferralLink, ReferralAlerts } from '../src/components/referrals/ReferralSettings';
import { CreatorDeal, PersonalProgress, ReferralCard } from '../src/components/referrals/ReferralProgress';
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

function Dashboard({ userId }: { userId: string }) {
  const { t } = useTranslation('referralMobile');
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const dashboard = useReferralDashboard(userId);
  const eligibility = useEligibility(userId);
  const candidate = useInvitation(userId, eligibility.eligible, !!eligibility.data?.dismissed);
  const [refreshing, setRefreshing] = useState(false);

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
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      contentContainerStyle={[styles.container, { paddingBottom: scrollBottomPadding + spacing[6] }]}
    >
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
        <>
          <ReferralLink dashboard={dashboard.data} userId={userId} edit={edit === 'username'} />
          {dashboard.data.deals.map((deal) => (
            <CreatorDeal key={deal.id} deal={deal} />
          ))}
          <PersonalProgress dashboard={dashboard.data} />
          {Platform.OS !== 'web' ? <ReferralAlerts dashboard={dashboard.data} userId={userId} /> : null}
        </>
      ) : null}
      {dashboard.isPending ? <ActivityIndicator /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  container: { width: '100%', maxWidth: 680, alignSelf: 'center', gap: spacing[4], padding: spacing[4] },
  retry: { gap: spacing[2], alignItems: 'center' },
});
