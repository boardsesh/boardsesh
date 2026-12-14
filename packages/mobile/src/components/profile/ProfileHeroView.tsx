import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type {
  HeroSentence,
  ProfileConsistency,
  ProfileTotals,
  ProfileWeekEntry,
  RecapKind,
  ResolvedProfileScope,
} from '@boardsesh/profile-stats';
import { LinearGradient } from 'expo-linear-gradient';
import { Fragment, memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { borderRadius, spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { heroTemplateKey, heroTemplateValues, splitEmphasis } from './hero-headline';
import { headlineTemplate } from './hero-headline-text';
import { ProfileGradePill } from './ProfileGradePill';
import { useProfileFormat } from './use-profile-format';
import { WeeklyVolumeBars } from './WeeklyVolumeBars';

/** Another climber's profile only: the own profile's avatar is already in the bar. */
export type HeroIdentity = { name: string; avatarUri?: string | null; action?: ReactNode };

export type ProfileHeroViewProps = {
  scope: ResolvedProfileScope;
  hero: HeroSentence;
  /** The scope's numbers. The hero shows sessions, flashes and the hardest grade. */
  totals: Pick<ProfileTotals, 'sessions' | 'flashes' | 'hardest'>;
  /** The trailing 12 weeks (see `WeeklyVolumeBars`). */
  weekSeries: readonly ProfileWeekEntry[];
  consistency: ProfileConsistency;
  followers: number;
  following: number;
  /** Opens the followers and following list. */
  onSocialPress: () => void;
  onScopePress: () => void;
  /** Another climber's profile: avatar, name and Follow above the sentence. */
  identity?: HeroIdentity;
  /** The month recap, when there is one. Own profile only; the action is a quiet text link. */
  recap?: { kind: RecapKind; month: string } | null;
  onPlayRecap?: () => void;
  onShareRecap?: () => void;
  /** How far the wash reaches up behind the transparent bar and large title. */
  topBleed?: number;
};

// Quiet: the grade's tint sits behind the bar and title and clears before the numbers.
const WASH_TOP_ALPHA = 0.28;
const WASH_MID_ALPHA = 0.1;
const AVATAR_SIZE = 64;
const HEADLINE_VARIANT = 'title1';
const SCOPE_ICON_SIZE = 12;

export const ProfileHeroView = memo(function ProfileHeroView({
  scope,
  hero,
  totals,
  weekSeries,
  consistency,
  followers,
  following,
  onSocialPress,
  onScopePress,
  identity,
  recap,
  onPlayRecap,
  onShareRecap,
  topBleed = 0,
}: ProfileHeroViewProps) {
  const { systemColors } = useTheme();
  const { t, count, monthName, scopeText, grade } = useProfileFormat();
  const isEmpty = hero.key.endsWith('.none');
  const hardestLabel = grade(totals.hardest);
  const gradeColor = (hardestLabel ? getGradeColor(hardestLabel) : undefined) ?? DEFAULT_GRADE_COLOR;

  const scopeLabel = useMemo(() => {
    const period = scopeText(scope);
    return scope.boardType === null
      ? period
      : t('mobile.profileSummary.scope.withBoard', { period, board: boardTypeLabel(scope.boardType) });
  }, [scope, scopeText, t]);

  const runs = useMemo(() => {
    const values = heroTemplateValues(hero, { count, month: monthName });
    // The key is a literal per template so the catalog scan sees every one.
    const template = headlineTemplate(heroTemplateKey(hero.key), t, values);
    return splitEmphasis(template);
  }, [hero, count, monthName, t]);

  const social = followers === 0 && following === 0 ? 'invite' : 'counts';
  const socialLabel =
    social === 'invite'
      ? t('mobile.profileSummary.social.crew')
      : t('mobile.profileSummary.social.counts', {
          followers: t('mobile.social.followerCount', { count: followers }),
          following: t('mobile.social.followingCount', { count: following }),
        });
  const socialLine = (
    <PressableSurface onPress={onSocialPress} feedback="opacity" style={styles.socialTarget}>
      <Text variant="footnote" color={social === 'invite' ? systemColors.accent : systemColors.secondaryLabel}>
        {socialLabel}
      </Text>
    </PressableSurface>
  );

  return (
    <View style={styles.root}>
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
      {identity ? (
        <View style={styles.identity}>
          <Avatar uri={identity.avatarUri} name={identity.name} size={AVATAR_SIZE} />
          <View style={styles.identityText}>
            <Text variant="title2" emphasized>
              {identity.name}
            </Text>
            {socialLine}
          </View>
          {identity.action}
        </View>
      ) : null}
      <PressableSurface
        onPress={onScopePress}
        feedback="opacity"
        accessibilityLabel={t('mobile.profileSummary.scope.a11y', { label: scopeLabel })}
        style={styles.scopeTarget}
      >
        <View style={[styles.scope, { backgroundColor: systemColors.fill, borderColor: systemColors.separator }]}>
          <Text variant="subheadline" emphasized>
            {scopeLabel}
          </Text>
          <Icon
            name="chevron.up.down"
            size={SCOPE_ICON_SIZE}
            color={systemColors.secondaryLabel}
            textVariant="subheadline"
          />
        </View>
      </PressableSurface>
      <Text variant={HEADLINE_VARIANT} emphasized accessibilityRole="header" style={styles.headline}>
        {runs.map((run, index) => (
          <Fragment key={`${index}-${run.text}`}>
            <Text
              variant={HEADLINE_VARIANT}
              emphasized
              color={run.tone === 'quiet' ? systemColors.secondaryLabel : undefined}
            >
              {run.text}
            </Text>
          </Fragment>
        ))}
      </Text>
      {isEmpty ? null : (
        <>
          <WeeklyVolumeBars weeks={weekSeries} consistency={consistency} />
          {recap && onPlayRecap ? (
            <View style={styles.recapRow}>
              <TextAction
                label={
                  recap.kind === 'full'
                    ? t('mobile.profileSummary.recap.playMonth', { month: monthName(recap.month) })
                    : t('mobile.profileSummary.recap.playSoFar')
                }
                onPress={onPlayRecap}
              />
              {onShareRecap ? (
                <TextAction label={t('mobile.profileSummary.recap.share')} onPress={onShareRecap} />
              ) : null}
            </View>
          ) : null}
          <View style={styles.stats}>
            <Stat label={t('mobile.profileSummary.stats.sessions')} first>
              <Text variant="title2" emphasized numeric>
                {totals.sessions}
              </Text>
            </Stat>
            <Stat label={t('mobile.profileSummary.stats.flashes')}>
              <Text variant="title2" emphasized numeric>
                {totals.flashes}
              </Text>
            </Stat>
            <Stat label={t('mobile.profileSummary.stats.hardest')}>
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
      {identity ? null : socialLine}
    </View>
  );
});

function Stat({ label, first = false, children }: { label: string; first?: boolean; children: ReactNode }) {
  const { systemColors } = useTheme();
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
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], marginBottom: spacing[4] },
  identityText: { flex: 1, minWidth: 0 },
  scopeTarget: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  scope: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1] + 2,
    borderRadius: borderRadius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  headline: { marginTop: spacing[2] },
  // Wraps at large text sizes rather than cutting "Share recap" off the edge.
  recapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[4],
    marginTop: spacing[1],
  },
  stats: { flexDirection: 'row', marginTop: spacing[4] },
  stat: { flex: 1, gap: 2, alignItems: 'flex-start', justifyContent: 'flex-end' },
  statDivided: { borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: spacing[3] },
  // Sits on the line of the other two numbers, which are title2 tall.
  pillRow: { minHeight: 28, justifyContent: 'center' },
  // A 44pt target round one footnote line.
  socialTarget: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
