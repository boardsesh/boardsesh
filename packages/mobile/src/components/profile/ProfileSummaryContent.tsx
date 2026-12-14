import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { ClimbingDaysCard } from './ClimbingDaysCard';
import { EditSectionsRow } from './EditSectionsRow';
import { GradePyramidCard } from './GradePyramidCard';
import { ImportHintCard } from './ImportHintCard';
import { LogbookPreviewCard, type LogbookPreviewEntry } from './LogbookPreviewCard';
import { MonthBarsCard } from './MonthBarsCard';
import type { ProfileSummary } from '@boardsesh/profile-stats';
import { ProfileHeroView, type HeroIdentity } from './ProfileHeroView';
import { ProfileSummaryView, type ProfileSummarySection } from './ProfileSummaryView';
import { SessionsPreviewCard, type SessionPreviewEntry } from './SessionsPreviewCard';
import { TopSendsShelf, type TopSendCardItem, type TopSendThumbnail } from './TopSendsShelf';

export type ProfileSummaryActions = {
  onScopePress: () => void;
  onSocialPress: () => void;
  onPlayRecap: () => void;
  onSeeAllTopSends: () => void;
  onOpenTopSend: (item: TopSendCardItem) => void;
  onSeeAllGrades?: () => void;
  onSeeAllDays?: () => void;
  onSeeAllLogbook: () => void;
  onSeeAllSessions: () => void;
  onOpenSession: (key: string) => void;
  onImport: () => void;
  onDismissImportHint: () => void;
  onEditSections: () => void;
};

export type ProfileSummaryContentProps = {
  /** `buildProfileSummary`'s output, for the scope the climber resolved. */
  summary: ProfileSummary;
  perspective: 'self' | 'other';
  /** Another climber's profile: avatar, name and Follow. */
  identity?: HeroIdentity;
  /** The first name, for third-person copy. Defaults to `identity.name`. */
  name?: string;
  followers: number;
  following: number;
  /** The viewer's local date, `YYYY-MM-DD`; rings today in the calendar. */
  today: string | null;
  topSends: readonly TopSendCardItem[];
  logbook: readonly LogbookPreviewEntry[];
  sessions: readonly SessionPreviewEntry[];
  /** Show the import invitation; the board brand when known. */
  importHint: { boardType: string | null } | null;
  actions: ProfileSummaryActions;
  topInset: number;
  bottomInset: number;
  nativeRootHeader: boolean;
  topBleed?: number;
  Thumbnail?: TopSendThumbnail;
};

/**
 * The one-scroll Profile for one resolved scope: every card below the hero describes the same
 * scope as the hero's sentence. Props only: the screen supplies the data and the callbacks.
 */
export const ProfileSummaryContent = memo(function ProfileSummaryContent({
  summary,
  perspective,
  identity,
  name,
  followers,
  following,
  today,
  topSends,
  logbook,
  sessions,
  importHint,
  actions,
  topInset,
  bottomInset,
  nativeRootHeader,
  topBleed,
  Thumbnail,
}: ProfileSummaryContentProps) {
  const isOwn = perspective === 'self';
  const { scope, totals } = summary;
  const focusEntry = useMemo(
    () => summary.monthSeries.find((entry) => entry.month === summary.focusMonth) ?? null,
    [summary.monthSeries, summary.focusMonth],
  );

  const ownerName = name ?? identity?.name;
  // A section with nothing to show is left out, so no empty gap stacks up between cards.
  const sections = useMemo(() => {
    const list: ProfileSummarySection[] = [];
    if (isOwn && importHint) {
      list.push({
        key: 'import',
        rhythm: 'card',
        node: (
          <ImportHintCard
            boardType={importHint.boardType}
            onAction={actions.onImport}
            onDismiss={actions.onDismissImportHint}
          />
        ),
      });
    }
    if (topSends.length > 0) {
      list.push({
        key: 'top-sends',
        node: (
          <TopSendsShelf
            items={topSends}
            onSeeAll={actions.onSeeAllTopSends}
            onOpen={actions.onOpenTopSend}
            Thumbnail={Thumbnail}
          />
        ),
      });
    }
    if (summary.gradePyramid.length > 0) {
      list.push({
        key: 'grades',
        node: (
          <GradePyramidCard
            rows={summary.gradePyramid}
            perspective={perspective}
            name={ownerName}
            onSeeAll={actions.onSeeAllGrades}
          />
        ),
      });
    }
    if (summary.monthSeries.some((entry) => entry.sends > 0)) {
      list.push({
        key: 'months',
        node: <MonthBarsCard months={summary.monthSeries} selectedMonth={summary.focusMonth} />,
      });
    }
    if (summary.focusMonth && focusEntry) {
      list.push({
        key: 'days',
        node: (
          <ClimbingDaysCard
            month={summary.focusMonth}
            climbingDays={focusEntry.climbingDays}
            today={today}
            onSeeAll={actions.onSeeAllDays}
          />
        ),
      });
    }
    if (logbook.length > 0) {
      list.push({
        key: 'logbook',
        node: <LogbookPreviewCard entries={logbook} onSeeAll={actions.onSeeAllLogbook} />,
      });
    }
    if (sessions.length > 0) {
      list.push({
        key: 'sessions',
        node: (
          <SessionsPreviewCard
            entries={sessions}
            onSeeAll={actions.onSeeAllSessions}
            onOpenSession={actions.onOpenSession}
          />
        ),
      });
    }
    return list;
  }, [
    isOwn,
    importHint,
    actions,
    topSends,
    Thumbnail,
    summary,
    perspective,
    ownerName,
    focusEntry,
    today,
    logbook,
    sessions,
  ]);

  return (
    <ProfileSummaryView
      topInset={topInset}
      bottomInset={bottomInset}
      nativeRootHeader={nativeRootHeader}
      hero={
        <ProfileHeroView
          scope={scope}
          hero={summary.hero}
          totals={totals}
          weekSeries={summary.weekSeries}
          consistency={summary.consistency}
          followers={followers}
          following={following}
          onSocialPress={actions.onSocialPress}
          onScopePress={actions.onScopePress}
          identity={identity}
          recap={isOwn && summary.recap ? { kind: summary.recap.kind, month: summary.recap.month } : null}
          onPlayRecap={actions.onPlayRecap}
          topBleed={topBleed}
        />
      }
      sections={sections}
      footer={
        isOwn ? (
          <View style={styles.footer}>
            <EditSectionsRow onPress={actions.onEditSections} />
          </View>
        ) : null
      }
    />
  );
});

const styles = StyleSheet.create({
  footer: { marginTop: SHELF_SECTION_GAP },
});
