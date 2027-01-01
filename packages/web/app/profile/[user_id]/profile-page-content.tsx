'use client';

import React, { useMemo } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import CircularProgress from '@mui/material/CircularProgress';
import MuiCard from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import TimelineOutlined from '@mui/icons-material/TimelineOutlined';
import FitnessCenterOutlined from '@mui/icons-material/FitnessCenterOutlined';
import ShowChartOutlined from '@mui/icons-material/ShowChartOutlined';
import { useTranslation } from 'react-i18next';
import { boardTypeLabel } from '@boardsesh/board-constants';
import { EmptyState } from '@/app/components/ui/empty-state';
import { ProfileHeaderShareInjector } from '@/app/components/profile-header-bridge/profile-header-bridge-context';
import { CssBarChart } from '@/app/components/charts/css-bar-chart';
import type {
  GetUserClimbPercentileQueryResponse,
  GetUserProfileStatsQueryResponse,
} from '@boardsesh/graphql/operations/ticks';
import styles from './profile-page.module.css';
import { useProfileData } from './hooks/use-profile-data';
import UserCard from './components/user-card';
import { AscentsFeed } from '@/app/components/activity-feed/ascents-feed';
import ProfileNavCard from './components/profile-nav-card';
import ProfileBetaSection from './components/profile-beta-section';
import type { UserProfile } from './utils/profile-constants';

type ProfilePageContentProps = {
  userId: string;
  initialProfile?: UserProfile | null;
  initialProfileStats?: GetUserProfileStatsQueryResponse['userProfileStats'] | null;
  initialPercentile?: GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null;
  initialIsOwnProfile?: boolean;
  initialNotFound?: boolean;
};

export default function ProfilePageContent({
  userId,
  initialProfile,
  initialProfileStats,
  initialPercentile,
  initialIsOwnProfile,
  initialNotFound,
}: ProfilePageContentProps) {
  const { t, i18n } = useTranslation('profile');
  const { t: tSettings } = useTranslation('settings');

  const { loading, notFound, profile, setProfile, isOwnProfile, statisticsSummary, overviewBars } = useProfileData(
    userId,
    {
      initialProfile: initialProfile ?? undefined,
      initialProfileStats: initialProfileStats ?? undefined,
      initialPercentile,
      initialIsOwnProfile,
      initialNotFound,
    },
  );

  const sharedDisplayName = useMemo(() => profile?.profile?.displayName || profile?.name || null, [profile]);

  if (loading) {
    return (
      <Box className={styles.layout}>
        <ProfileHeaderShareInjector displayName={null} isActive={false} />
        <Box component="main" className={styles.loadingContent}>
          <CircularProgress size={48} />
        </Box>
      </Box>
    );
  }

  if (notFound) {
    return (
      <Box className={styles.layout}>
        <ProfileHeaderShareInjector displayName={null} isActive={false} />
        <Box component="main" className={styles.content}>
          <EmptyState description={t('empty.userNotFound')} />
        </Box>
      </Box>
    );
  }

  if (profile?.canViewActivity === false) {
    return (
      <Box className={styles.layout}>
        <ProfileHeaderShareInjector displayName={sharedDisplayName} isActive={false} />
        <Box component="main" className={styles.content}>
          <UserCard userId={userId} profile={profile} isOwnProfile={isOwnProfile} onProfileUpdate={setProfile} />
          <EmptyState description={tSettings('privacy.privateProfile')} />
          {profile.isPrivate && <ProfileBetaSection userId={userId} restrictedProfile />}
        </Box>
      </Box>
    );
  }

  // This summary is already available in the initial HTML. Detailed charts
  // and the logbook still use the visitor's credentials in the browser.
  const boards = [...new Set(statisticsSummary.layoutPercentages.map((layout) => layout.boardType))];
  return (
    <Box className={styles.layout}>
      <ProfileHeaderShareInjector displayName={sharedDisplayName} isActive={Boolean(profile)} />
      <Box component="main" className={styles.content}>
        {profile && (
          <UserCard userId={userId} profile={profile} isOwnProfile={isOwnProfile} onProfileUpdate={setProfile} />
        )}

        {statisticsSummary.totalAscents > 0 && boards.length > 0 && (
          <Typography component="p" variant="body2">
            {t('metadata.profile.ogDescriptionCount', {
              count: statisticsSummary.totalAscents,
              boards: new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(boards.map(boardTypeLabel)),
            })}
          </Typography>
        )}

        {/* Overview: last 3 months activity */}
        {overviewBars && overviewBars.length > 0 && (
          <MuiCard className={styles.statsCard}>
            <CardContent>
              <Typography variant="body2" component="span" fontWeight={600} sx={{ mb: 1, display: 'block' }}>
                {t('page.lastThreeMonths')}
              </Typography>
              <CssBarChart
                bars={overviewBars}
                height={100}
                mobileHeight={80}
                showLegend={false}
                ariaLabel={t('page.activityChartLabel')}
              />
            </CardContent>
          </MuiCard>
        )}

        {/* Beta videos contributed by this user */}
        {profile && <ProfileBetaSection userId={userId} />}

        {/* Navigation cards */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <ProfileNavCard
            title={t('nav.statistics.title')}
            subtitle={
              statisticsSummary.totalAscents > 0
                ? t('nav.statistics.subtitleSent', { count: statisticsSummary.totalAscents })
                : t('nav.statistics.subtitleEmpty')
            }
            href={`/profile/${userId}/statistics`}
            icon={<ShowChartOutlined />}
          />
          <ProfileNavCard
            title={t('nav.sessions.title')}
            subtitle={t('nav.sessions.subtitle')}
            href={`/profile/${userId}/sessions`}
            icon={<TimelineOutlined />}
          />
          <ProfileNavCard
            title={t('nav.createdClimbs.title')}
            subtitle={isOwnProfile ? t('nav.createdClimbs.subtitleOwn') : t('nav.createdClimbs.subtitleOther')}
            href={`/profile/${userId}/climbs`}
            icon={<FitnessCenterOutlined />}
          />
        </Box>
        {profile && <AscentsFeed userId={userId} isOwnProfile={isOwnProfile} />}
      </Box>
    </Box>
  );
}
