import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { HeroSentence, ProfileConsistency, ProfileTotals, ProfileWeekEntry } from '@boardsesh/profile-stats';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { spacing } from '../../theme/tokens';
import { selectByVariant } from '../../theme/variants';
import { AppMenu } from '../AppMenu';
import { Avatar } from '../Avatar';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { InstagramLink } from '../you/PublicProfileHeaderBlock';
import { heroCaptionKey, heroTemplateKey, heroTemplateValues, splitEmphasis } from './hero-headline';
import { headlineCaption, headlineTemplate } from './hero-headline-text';
import { heroStatsStack } from './hero-layout';
import { ProfileGradePill } from './ProfileGradePill';
import { PROFILE_STALE_OPACITY } from './ProfileSummaryView';
import { recapLinkLabel, type RecapEntry } from './recap/recap-entry';
import { useProfileFormat } from './use-profile-format';
import type { ProfileScopeMenuModel } from './use-profile-scope-menu';
import { WeeklyVolumeBars } from './WeeklyVolumeBars';

/** Another climber's profile only: the own profile's avatar is already in the bar. */
export type HeroIdentity = {
  name: string;
  avatarUri?: string | null;
  action?: ReactNode;
  /** Their Instagram, as a chip under the counts; left out when they gave none. */
  instagramUrl?: string | null;
};

/** Which of the two lists a tap on the counts opens. */
export type HeroSocialList = 'followers' | 'following';

export type ProfileHeroViewProps = {
  hero: HeroSentence;
  /** The scope's numbers. The hero shows sessions, flashes and the hardest grade. */
  totals: Pick<ProfileTotals, 'sessions' | 'flashes' | 'hardest'>;
  /** The trailing 12 weeks (see `WeeklyVolumeBars`). */
  weekSeries: readonly ProfileWeekEntry[];
  consistency: ProfileConsistency;
  followers: number;
  following: number;
  /** Opens the followers or the following list: each count is its own target. */
  onSocialPress: (list: HeroSocialList) => void;
  /**
   * Whose page. With nobody followed and no followers your own page offers "Find your crew";
   * someone else's always shows their counts, zeros included.
   */
  perspective?: 'self' | 'other';
  /** The scope capsule: what the page shows, opening the one scope pop-up. */
  scopeMenu: ProfileScopeMenuModel;
  /** Another climber's profile: avatar, name and Follow above the sentence. */
  identity?: HeroIdentity;
  /**
   * The recap the scope has: a month's, a year's, or the logbook import for a thin year. Own
   * profile only; the action is one quiet text link. Sharing lives inside the recap it opens.
   */
  recap?: RecapEntry | null;
  onPlayRecap?: (entry: RecapEntry) => void;
  /** Liquid Glass only: how far the wash reaches up behind the transparent bar and large title. */
  topBleed?: number;
  /** The numbers are the scope before, standing in while the one picked loads: they fade. */
  stale?: boolean;
  /** The viewer's local date, `YYYY-MM-DD`: a finished month's caption drops "yet". */
  today?: string | null;
  /** "· Rung 6" after the counts (#8409): quiet text, not a button. Null or left out draws none. */
  rung?: number | null;
};

// Liquid Glass only. Quiet: the grade's tint sits behind the bar and title and clears before the numbers.
const WASH_TOP_ALPHA = 0.28;
const WASH_MID_ALPHA = 0.1;
const AVATAR_SIZE = 64;
const HEADLINE_VARIANT = 'title1';
// Room for "September 2026 · Tension" at the default text size.
const SCOPE_MENU_MAX_WIDTH = 300;
/** The wash runs up behind the status bar, the bar and the large title. */
export const PROFILE_HERO_TOP_BLEED = 260;

export const ProfileHeroView = memo(function ProfileHeroView({
  hero,
  totals,
  weekSeries,
  consistency,
  followers,
  following,
  onSocialPress,
  perspective = 'self',
  scopeMenu,
  identity,
  recap,
  onPlayRecap,
  topBleed = 0,
  stale = false,
  today = null,
  rung = null,
}: ProfileHeroViewProps) {
  const { systemColors, variant } = useTheme();
  const { t, count, monthName, grade } = useProfileFormat();
  // Material's bar is opaque, so the wash would start in a hard edge under it. The
  // page keeps the one ground every other Material tab has.
  const hasWash = selectByVariant(variant, { liquidGlass: true, material: false });
  const { t: tPoints } = useTranslation('contributions');
  const stacked = heroStatsStack(useWindowDimensions().fontScale);
  const isEmpty = hero.key.endsWith('.none');
  // A climber with nothing logged still gets the way to bring a logbook in.
  const recapShows = !isEmpty || recap?.kind === 'yearImport';
  const hardestLabel = grade(totals.hardest);
  const gradeColor = (hardestLabel ? getGradeColor(hardestLabel) : undefined) ?? DEFAULT_GRADE_COLOR;

  const { runs, caption } = useMemo(() => {
    const values = heroTemplateValues(hero, { count, month: monthName });
    // The key is a literal per template so the catalog scan sees every one.
    const template = headlineTemplate(heroTemplateKey(hero.key), t, values);
    const captionKey = heroCaptionKey(hero, today);
    return {
      runs: splitEmphasis(template),
      caption: captionKey ? headlineCaption(captionKey, t, values) : null,
    };
  }, [hero, today, count, monthName, t]);

  const invite = perspective === 'self' && followers === 0 && following === 0;
  const socialLine = invite ? (
    <PressableSurface onPress={() => onSocialPress('followers')} feedback="opacity" style={styles.socialTarget}>
      <Text variant="footnote" color={systemColors.accent}>
        {t('mobile.profileSummary.social.crew')}
      </Text>
    </PressableSurface>
  ) : (
    <View style={styles.socialCounts}>
      <PressableSurface
        onPress={() => onSocialPress('followers')}
        accessibilityRole="button"
        feedback="opacity"
        style={styles.socialTarget}
      >
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('mobile.social.followerCount', { count: followers })}
        </Text>
      </PressableSurface>
      <Text variant="footnote" color={systemColors.tertiaryLabel}>
        {' · '}
      </Text>
      <PressableSurface
        onPress={() => onSocialPress('following')}
        accessibilityRole="button"
        feedback="opacity"
        style={styles.socialTarget}
      >
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('mobile.social.followingCount', { count: following })}
        </Text>
      </PressableSurface>
      {rung !== null && rung >= 1 ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} testID="profile-hero-rung">
          <Text variant="footnote" color={systemColors.tertiaryLabel}>
            {' · '}
          </Text>
          {tPoints('standing.rung', { rung })}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={styles.root}>
      {hasWash ? (
        <LinearGradient
          pointerEvents="none"
          colors={[
            withAlpha(gradeColor, WASH_TOP_ALPHA),
            withAlpha(gradeColor, WASH_MID_ALPHA),
            withAlpha(gradeColor, 0),
          ]}
          locations={[0, 0.4, 0.85]}
          style={[styles.wash, { top: -topBleed }]}
        />
      ) : null}
      {identity ? (
        <View style={styles.identity}>
          <View style={styles.identityRow}>
            <Avatar uri={identity.avatarUri} name={identity.name} size={AVATAR_SIZE} />
            <View style={styles.identityText}>
              <Text variant="title2" emphasized>
                {identity.name}
              </Text>
              {socialLine}
              {identity.instagramUrl ? <InstagramLink url={identity.instagramUrl} /> : null}
            </View>
          </View>
          {identity.action}
        </View>
      ) : null}
      <View style={styles.scopeRow}>
        <AppMenu
          label={scopeMenu.label}
          accessibilityLabel={scopeMenu.accessibilityLabel}
          actions={scopeMenu.actions}
          onSelectIndex={scopeMenu.onSelectIndex}
          maxWidth={SCOPE_MENU_MAX_WIDTH}
        />
      </View>
      <View style={stale ? styles.stale : null} accessibilityState={stale ? { busy: true } : undefined}>
        {/* A fallen-back page: what the period asked for lacked, small, before the all-time line. */}
        {caption ? (
          <Text variant="subheadline" tone="secondary" style={styles.caption}>
            {caption}
          </Text>
        ) : null}
        <Text
          variant={HEADLINE_VARIANT}
          emphasized
          accessibilityRole="header"
          style={caption ? styles.headlineUnderCaption : styles.headline}
        >
          {runs.map((run, index) => (
            <Text
              key={`${index}-${run.text}`}
              variant={HEADLINE_VARIANT}
              emphasized
              color={run.tone === 'quiet' ? systemColors.secondaryLabel : undefined}
            >
              {run.text}
            </Text>
          ))}
        </Text>
        {isEmpty ? null : <WeeklyVolumeBars weeks={weekSeries} consistency={consistency} />}
        {recap && onPlayRecap && recapShows ? (
          <View style={styles.recapRow}>
            <TextAction label={recapLinkLabel(recap, t, monthName)} onPress={() => onPlayRecap(recap)} />
          </View>
        ) : null}
        {isEmpty ? null : (
          <>
            <View style={stacked ? styles.statsStacked : styles.stats}>
              <Stat label={t('mobile.profileSummary.stats.sessions')} first stacked={stacked}>
                <Text variant="title2" emphasized numeric>
                  {totals.sessions}
                </Text>
              </Stat>
              <Stat label={t('mobile.profileSummary.stats.flashes')} stacked={stacked}>
                <Text variant="title2" emphasized numeric>
                  {totals.flashes}
                </Text>
              </Stat>
              <Stat label={t('mobile.profileSummary.stats.hardest')} stacked={stacked}>
                {hardestLabel ? (
                  <View style={styles.pillRow}>
                    <ProfileGradePill grade={hardestLabel} />
                  </View>
                ) : (
                  <Text variant="title2" emphasized tone="tertiary">
                    –
                  </Text>
                )}
              </Stat>
            </View>
          </>
        )}
      </View>
      {identity ? null : socialLine}
    </View>
  );
});

type StatProps = { label: string; first?: boolean; stacked: boolean; children: ReactNode };

/** One number over its label; stacked (large text) the number leads its label on one row. */
function Stat({ label, first = false, stacked, children }: StatProps) {
  const { systemColors } = useTheme();
  if (stacked) {
    return (
      <View style={styles.statRow}>
        {children}
        <Text variant="footnote" tone="secondary" style={styles.statRowLabel}>
          {label}
        </Text>
      </View>
    );
  }
  return (
    <View style={[styles.stat, first ? null : [styles.statDivided, { borderColor: systemColors.separator }]]}>
      {children}
      <Text variant="footnote" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  wash: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  // Follow stretches across its own row. Beside the avatar it can spill off the right edge.
  identity: { gap: spacing[3], marginBottom: spacing[4] },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  identityText: { flex: 1, minWidth: 0 },
  scopeRow: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  headline: { marginTop: spacing[2] },
  // Directly under the capsule, so it reads as what the capsule's period was missing.
  caption: { marginTop: spacing[1] },
  headlineUnderCaption: { marginTop: spacing[1] },
  stale: { opacity: PROFILE_STALE_OPACITY },
  recapRow: { alignItems: 'flex-start', marginTop: spacing[1] },
  stats: { flexDirection: 'row', marginTop: spacing[4] },
  stat: { flex: 1, gap: 2, alignItems: 'flex-start', justifyContent: 'flex-end' },
  statDivided: { borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: spacing[3] },
  statsStacked: { marginTop: spacing[4], gap: spacing[2] },
  statRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing[2] },
  statRowLabel: { flexShrink: 1 },
  // Sits on the line of the other two numbers, which are title2 tall.
  pillRow: { minHeight: 28, justifyContent: 'center' },
  socialCounts: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  // A 44pt target round one footnote line.
  socialTarget: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
