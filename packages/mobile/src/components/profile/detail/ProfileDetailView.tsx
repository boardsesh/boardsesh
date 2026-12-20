import type { ProfileSummary } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { ProfileSummaryDetailKind } from '../../../lib/profile-summary/detail-route';
import { EmptyState } from '../../EmptyState';
import type { TopSendCardItem, TopSendThumbnail } from '../TopSendCard';
import { useProfileFormat } from '../use-profile-format';
import { ClimbingDaysDetailView } from './ClimbingDaysDetailView';
import { hasDetailData } from './detail-lists';
import { GradesDetailView } from './GradesDetailView';
import { MonthsDetailView } from './MonthsDetailView';
import { ScopeCaption } from './ScopeCaption';
import { TopSendsDetailView } from './TopSendsDetailView';

export type ProfileDetailViewProps = {
  kind: ProfileSummaryDetailKind;
  summary: ProfileSummary;
  topSends: readonly TopSendCardItem[];
  perspective: 'self' | 'other';
  /** The climber's name, for the third-person headlines. */
  name?: string;
  /** The viewer's local date, `YYYY-MM-DD`. */
  today: string | null;
  onOpenTopSend: (item: TopSendCardItem) => void;
  /** Leave out where a month has no logbook to open. */
  onOpenMonth?: (month: string) => void;
  Thumbnail?: TopSendThumbnail;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

/**
 * One detail screen's page for a resolved summary, props only: the connected screen and the stories
 * both render it. A scope with nothing to draw is a short placard under the scope caption, not a
 * blank chart.
 */
export const ProfileDetailView = memo(function ProfileDetailView(props: ProfileDetailViewProps) {
  const { kind, summary, topSends, perspective, name, today, bottomInset, refreshing, onRefresh } = props;
  const { t } = useProfileFormat();
  if (!hasDetailData(kind, summary, topSends)) {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }} testID="profile-detail-empty">
        <View style={styles.empty}>
          <ScopeCaption scope={summary.scope} />
          <EmptyState
            size="section"
            title={t('mobile.profileSummary.detail.emptyTitle')}
            body={t('mobile.profileSummary.detail.emptyBody')}
          />
        </View>
      </ScrollView>
    );
  }
  switch (kind) {
    case 'grades':
      return (
        <GradesDetailView
          summary={summary}
          perspective={perspective}
          name={name}
          bottomInset={bottomInset}
          refreshing={refreshing}
          onRefresh={onRefresh}
        />
      );
    case 'climbing-days':
      return (
        <ClimbingDaysDetailView
          summary={summary}
          today={today}
          bottomInset={bottomInset}
          refreshing={refreshing}
          onRefresh={onRefresh}
        />
      );
    case 'months':
      return (
        <MonthsDetailView
          summary={summary}
          onOpenMonth={props.onOpenMonth}
          bottomInset={bottomInset}
          refreshing={refreshing}
          onRefresh={onRefresh}
        />
      );
    case 'top-sends':
      return (
        <TopSendsDetailView
          summary={summary}
          items={topSends}
          perspective={perspective}
          name={name}
          onOpen={props.onOpenTopSend}
          Thumbnail={props.Thumbnail}
          bottomInset={bottomInset}
          refreshing={refreshing}
          onRefresh={onRefresh}
        />
      );
  }
});

const styles = StyleSheet.create({
  empty: { paddingTop: 8 },
});
