import type { ProfileSummary } from '@boardsesh/profile-stats';
import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View, type ScrollViewProps } from 'react-native';
import type { ScrollEdgeListProps } from '../../hooks/use-scroll-edge-backdrop';
import type { ProfileSectionId } from '../../lib/profile-sections';
import type { YearRecapPromo } from '../../lib/profile-summary/year-recap-promo';
import { spacing } from '../../theme/tokens';
import { BoardThumbnail, type BoardThumbnailBoard } from '../boards/BoardThumbnail';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { LogbookImportCardView } from '../you/LogbookImportCardView';
import { ClimbingDaysCard } from './ClimbingDaysCard';
import { EditSectionsRow } from './EditSectionsRow';
import { GradePyramidCard } from './GradePyramidCard';
import { LogbookPreviewCard, type LogbookPreviewEntry } from './LogbookPreviewCard';
import { MonthBarsCard } from './MonthBarsCard';
import {
  followerLineRung,
  type PublicContributionStanding,
  type PublicRungPlacement,
} from './points/public-points-model';
import { ProfileHeroView, type HeroIdentity, type HeroSocialList } from './ProfileHeroView';
import { ProfileSummaryView, type ProfileSummarySection } from './ProfileSummaryView';
import { heroRecapEntryOf, type RecapEntry } from './recap/recap-entry';
import { SessionsPreviewCard, type SessionPreviewEntry } from './SessionsPreviewCard';
import { TopSendsShelf, type TopSendCardItem, type TopSendThumbnail } from './TopSendsShelf';
import type { ProfileScopeMenuModel } from './use-profile-scope-menu';
import { YearRecapCard } from './YearRecapCard';

export type ProfileSummaryActions = {
  onSocialPress: (list: HeroSocialList) => void;
  /** Opens what the hero's recap link names. Own profile only: leave out to hide the link. */
  onPlayRecap?: (entry: RecapEntry) => void;
  /** The year card's actions: play the year, bring the logbook over, close it for the year. */
  onPlayYearRecap?: (year: number) => void;
  onImportLogbook?: () => void;
  onDismissYearRecap?: (year: number) => void;
  onSeeAllTopSends?: () => void;
  onOpenTopSend: (item: TopSendCardItem) => void;
  onSeeAllGrades?: () => void;
  onSeeAllDays?: () => void;
  onSeeAllMonths?: () => void;
  onSeeAllLogbook?: () => void;
  onSeeAllSessions?: () => void;
  onOpenSession: (key: string) => void;
  onImport: () => void;
  onDismissImportHint: () => void;
  onEditSections: () => void;
};

/** Progress's "Sent on {Brand} before Boardsesh?" card: the board it offers and, when it is the active one, its art. */
export type ProfileImportHint = { boardType: string; board: BoardThumbnailBoard | null };

/**
 * Sections drawn by a connected shelf the screen supplies: they load their own data and hide when empty.
 * `points` is drawn on your own profile only, whatever the screen hands in: it reads your own standing.
 * Another climber's profile draws `publicPoints` in that slot instead.
 */
export type ProfileSummaryShelves = Partial<Record<'points' | 'benchmarks' | 'playlists' | 'betaVideos', ReactNode>>;

export type ProfileSummaryContentProps = {
  /** `buildProfileSummary`'s output, for the scope the climber resolved. */
  summary: ProfileSummary;
  /**
   * `summary` is the scope before, standing in while the one picked loads: the hero's numbers and
   * the scoped cards fade so they never read as the new scope's. Logbook, Sessions and the
   * shelves do not follow the scope, so they stay as they are.
   */
  stale?: boolean;
  perspective: 'self' | 'other';
  /** The switched-on sections, in order. A section not listed mounts nothing. */
  sections: readonly ProfileSectionId[];
  /** The hero's scope capsule and its pop-up. */
  scopeMenu: ProfileScopeMenuModel;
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
  /** Show the import card. Own profile only. */
  importHint: ProfileImportHint | null;
  /** December and January's card for the year that just ran. Own profile only. */
  yearRecapPromo?: YearRecapPromo | null;
  /** The board a thin year's logbook import opens on, for the hero's link; null for none. */
  recapImportBoard?: string | null;
  shelves?: ProfileSummaryShelves;
  /** Another climber's Points shelf (`PublicPointsSection`), in the `points` slot; never on your own. */
  publicPoints?: ReactNode;
  /**
   * The owner's rung and points (the planned `PublicUserProfile.contributionStanding`), for the
   * follower line's "· Rung 6". Null or left out draws no run.
   */
  contributionStanding?: PublicContributionStanding | null;
  /** TEMPORARY (D1): which follower lines carry the rung. */
  rungPlacement?: PublicRungPlacement;
  /**
   * Someone else's profile: the quiet link to the climbs they set, where your own has Edit sections.
   * A connected row that hides itself when they set none.
   */
  createdClimbs?: ReactNode;
  actions: ProfileSummaryActions;
  topInset: number;
  bottomInset: number;
  nativeRootHeader: boolean;
  topBleed?: number;
  Thumbnail?: TopSendThumbnail;
  scrollEdgeProps?: ScrollEdgeListProps;
  onScroll?: ScrollViewProps['onScroll'];
  refreshing?: boolean;
  onRefresh?: () => void;
};

/**
 * The one-scroll Profile for one resolved scope: every card below the hero describes the same
 * scope as the hero's sentence. Props only: the screen supplies the data and the callbacks.
 */
/** The sections whose numbers come from the scoped summary. */
const SCOPED_SECTIONS: ReadonlySet<ProfileSectionId> = new Set(['topSends', 'grades', 'climbingDays', 'months']);

export const ProfileSummaryContent = memo(function ProfileSummaryContent({
  summary,
  stale = false,
  perspective,
  sections,
  scopeMenu,
  identity,
  name,
  followers,
  following,
  today,
  topSends,
  logbook,
  sessions,
  importHint,
  yearRecapPromo = null,
  recapImportBoard = null,
  shelves,
  publicPoints,
  contributionStanding = null,
  rungPlacement,
  createdClimbs,
  actions,
  topInset,
  bottomInset,
  nativeRootHeader,
  topBleed,
  Thumbnail,
  scrollEdgeProps,
  onScroll,
  refreshing,
  onRefresh,
}: ProfileSummaryContentProps) {
  const isOwn = perspective === 'self';
  const ownerName = name ?? identity?.name;

  // A section with nothing to show is left out, so no empty gap stacks up between cards.
  const rows = useMemo(() => {
    const focusEntry = summary.monthSeries.find((entry) => entry.month === summary.focusMonth) ?? null;
    const draw = (sectionId: ProfileSectionId): ProfileSummarySection | null => {
      switch (sectionId) {
        case 'topSends':
          return topSends.length > 0
            ? {
                key: sectionId,
                node: (
                  <TopSendsShelf
                    items={topSends}
                    onSeeAll={actions.onSeeAllTopSends}
                    onOpen={actions.onOpenTopSend}
                    Thumbnail={Thumbnail}
                  />
                ),
              }
            : null;
        case 'grades':
          return summary.gradePyramid.length > 0
            ? {
                key: sectionId,
                node: (
                  <GradePyramidCard
                    rows={summary.gradePyramid}
                    perspective={perspective}
                    name={ownerName}
                    onSeeAll={actions.onSeeAllGrades}
                  />
                ),
              }
            : null;
        case 'climbingDays':
          return summary.focusMonth && focusEntry
            ? {
                key: sectionId,
                node: (
                  <ClimbingDaysCard
                    month={summary.focusMonth}
                    climbingDays={focusEntry.climbingDays}
                    today={today}
                    onSeeAll={actions.onSeeAllDays}
                  />
                ),
              }
            : null;
        case 'months':
          return summary.monthSeries.some((entry) => entry.sends > 0)
            ? {
                key: sectionId,
                node: (
                  <MonthBarsCard
                    months={summary.monthSeries}
                    selectedMonth={summary.focusMonth}
                    onSeeAll={actions.onSeeAllMonths}
                  />
                ),
              }
            : null;
        case 'sessions':
          return sessions.length > 0
            ? {
                key: sectionId,
                node: (
                  <SessionsPreviewCard
                    entries={sessions}
                    onSeeAll={actions.onSeeAllSessions}
                    onOpenSession={actions.onOpenSession}
                  />
                ),
              }
            : null;
        case 'logbook':
          return logbook.length > 0
            ? { key: sectionId, node: <LogbookPreviewCard entries={logbook} onSeeAll={actions.onSeeAllLogbook} /> }
            : null;
        case 'points':
        case 'benchmarks':
        case 'playlists':
        case 'betaVideos': {
          const shelf = sectionId === 'points' && !isOwn ? publicPoints : shelves?.[sectionId];
          return shelf ? { key: sectionId, node: shelf, rhythm: 'bare' } : null;
        }
      }
    };
    const list: ProfileSummarySection[] = [];
    const { onPlayYearRecap, onImportLogbook, onDismissYearRecap } = actions;
    if (isOwn && yearRecapPromo && onPlayYearRecap && onImportLogbook && onDismissYearRecap) {
      list.push({
        key: 'yearRecap',
        rhythm: 'card',
        node: (
          <YearRecapCard
            promo={yearRecapPromo}
            onPlay={onPlayYearRecap}
            onImport={onImportLogbook}
            onDismiss={onDismissYearRecap}
          />
        ),
      });
    }
    // A thin year's card already offers the import: one invitation at a time.
    if (isOwn && importHint && yearRecapPromo?.kind !== 'import') {
      list.push({
        key: 'importHint',
        rhythm: 'card',
        node: (
          <LogbookImportCardView
            boardType={importHint.boardType}
            thumbnail={importHint.board ? <BoardThumbnail board={importHint.board} size="regular" /> : undefined}
            onOpen={actions.onImport}
            onDismiss={actions.onDismissImportHint}
            style={styles.importCard}
          />
        ),
      });
    }
    for (const sectionId of sections) {
      const row = draw(sectionId);
      if (row) {
        list.push(stale && SCOPED_SECTIONS.has(sectionId) ? { ...row, stale: true } : row);
      }
    }
    return list;
  }, [
    summary,
    stale,
    sections,
    isOwn,
    importHint,
    yearRecapPromo,
    actions,
    topSends,
    Thumbnail,
    perspective,
    ownerName,
    today,
    logbook,
    sessions,
    shelves,
    publicPoints,
  ]);

  const lineRung = followerLineRung(contributionStanding, perspective, rungPlacement);

  const hero = useMemo(
    () => (
      <ProfileHeroView
        hero={summary.hero}
        totals={summary.totals}
        weekSeries={summary.weekSeries}
        consistency={summary.consistency}
        followers={followers}
        following={following}
        onSocialPress={actions.onSocialPress}
        perspective={perspective}
        scopeMenu={scopeMenu}
        identity={identity}
        recap={heroRecapEntryOf({ summary, perspective, stale, today, importBoard: recapImportBoard })}
        onPlayRecap={actions.onPlayRecap}
        topBleed={topBleed}
        stale={stale}
        today={today}
        rung={lineRung}
      />
    ),
    [
      summary,
      stale,
      followers,
      following,
      actions,
      scopeMenu,
      identity,
      perspective,
      today,
      recapImportBoard,
      topBleed,
      lineRung,
    ],
  );

  const footer = useMemo(
    () =>
      isOwn ? (
        <View style={styles.footer}>
          <EditSectionsRow onPress={actions.onEditSections} />
        </View>
      ) : (
        (createdClimbs ?? null)
      ),
    [isOwn, actions, createdClimbs],
  );

  return (
    <ProfileSummaryView
      topInset={topInset}
      bottomInset={bottomInset}
      nativeRootHeader={nativeRootHeader}
      hero={hero}
      sections={rows}
      footer={footer}
      scrollEdgeProps={scrollEdgeProps}
      onScroll={onScroll}
      refreshing={refreshing}
      onRefresh={onRefresh}
    />
  );
});

const styles = StyleSheet.create({
  footer: { marginTop: SHELF_SECTION_GAP },
  // The list's card rhythm puts the gap above it; the sides match every Profile card.
  importCard: { marginHorizontal: spacing[4] },
});
