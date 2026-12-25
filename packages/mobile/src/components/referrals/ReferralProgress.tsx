import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  referralAchievements,
  type ReferralBonus,
  type ReferralRule,
  type ReferralCounts,
  type ReferralDashboard,
  type ReferralDeal,
} from '@boardsesh/shared-schema/referrals';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { ContributorPointsNote } from './ContributorPointsNote';

export function ReferralCard({
  title,
  children,
  continues,
}: {
  title: string;
  children: ReactNode;
  continues?: boolean;
}) {
  const { systemColors } = useTheme();
  return (
    <View
      style={[styles.card, continues && styles.continues, { backgroundColor: systemColors.secondaryGroupedBackground }]}
    >
      <Text accessibilityRole="header" variant="title3">
        {title}
      </Text>
      {children}
    </View>
  );
}

function Counts({ counts }: { counts: ReferralCounts }) {
  const { t } = useTranslation('referralMobile');
  const { systemColors } = useTheme();
  return (
    <View style={styles.metrics}>
      {(['signup', 'activation', 'retention'] as const).map((target) => (
        <View key={target} accessible style={styles.metric}>
          <Text variant="title1" numeric color={systemColors.accent}>
            {counts[target] ?? '–'}
          </Text>
          <Text variant="footnote" tone="secondary">
            {t(`target.${target}`)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Progress({ label, current, goal }: { label: string; current: number | null; goal: number }) {
  const { systemColors } = useTheme();
  const count = current === null ? null : Math.min(current, goal);
  return (
    <View
      style={styles.progress}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={count === null ? undefined : { min: 0, max: goal, now: count }}
    >
      <View style={styles.row}>
        <Text variant="subheadline" emphasized style={styles.label}>
          {label}
        </Text>
        {count === goal ? <Icon name="checkmark.circle.fill" size={20} color={systemColors.accent} /> : null}
        <Text variant="footnote" numeric tone="secondary">
          {count ?? '–'} / {goal}
        </Text>
      </View>
      {count === null ? null : (
        <View style={[styles.track, { backgroundColor: systemColors.fill }]}>
          <View style={[styles.fill, { backgroundColor: systemColors.accent, width: `${(100 * count) / goal}%` }]} />
        </View>
      )}
    </View>
  );
}

export function PersonalProgress({ dashboard }: { dashboard: ReferralDashboard }) {
  const { t } = useTranslation('referralMobile');
  const { counts } = dashboard;
  return (
    <>
      <ReferralCard title={t('crew')}>
        <Counts counts={counts} />
        {counts.activation === null ? (
          <Text variant="footnote" tone="secondary">
            {t('unlock')}
          </Text>
        ) : null}
        <Text variant="footnote" tone="secondary">
          {t('qualification')}
        </Text>
      </ReferralCard>
      <ReferralCard title={t('achievements')}>
        {referralAchievements
          // Community builder counts invites earning contributor points: hidden while points are off.
          .filter(({ target }) => target !== 'contributors' || dashboard.contributorPoints)
          .map(({ key, target, threshold }) => (
            <Progress key={key} label={t(`achievement.${key}`)} current={counts[target]} goal={threshold} />
          ))}
        <ContributorPointsNote contributorPoints={dashboard.contributorPoints} />
      </ReferralCard>
    </>
  );
}

interface Formatters {
  date: Intl.DateTimeFormat;
  money: (cents: number) => string;
}

type DealSummary = { type: 'deal'; deal: ReferralDeal; totalPaid: number };
type BonusEntry = { type: 'bonus'; bonus: ReferralBonus; rule?: ReferralRule; last: boolean };
export type CreatorRow = (DealSummary | BonusEntry) & { key: string; formatters: Formatters };

// Only the rows in FlashList's window mount. Share the lookup work and formatters across each deal.
export function creatorRows(deals: ReferralDeal[], language: string): CreatorRow[] {
  const rows: CreatorRow[] = [];
  const date = new Intl.DateTimeFormat(language, { timeZone: 'UTC' });
  for (const deal of deals) {
    const format = new Intl.NumberFormat(language, {
      style: 'currency',
      currency: deal.currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const formatters = { date, money: (cents: number) => format.format(cents / 100) };
    const totalPaid = deal.bonuses.reduce(
      (total, bonus) => total + (bonus.status === 'paid' ? bonus.amountCents : 0),
      0,
    );
    rows.push({ key: `deal:${deal.id}`, type: 'deal', deal, totalPaid, formatters });
    const rules = new Map(deal.rules.map((rule) => [rule.id, rule]));
    deal.bonuses.forEach((bonus, index) => {
      rows.push({
        key: `bonus:${deal.id}:${bonus.id}`,
        type: 'bonus',
        bonus,
        rule: rules.get(bonus.ruleId),
        last: index === deal.bonuses.length - 1,
        formatters,
      });
    });
  }
  return rows;
}

export const CreatorProgressRow = memo(function CreatorProgressRow({ item }: { item: CreatorRow }) {
  const { t } = useTranslation('referralMobile');
  const { systemColors } = useTheme();
  const { date, money } = item.formatters;
  if (item.type === 'bonus') {
    const { bonus, rule } = item;
    return (
      <View
        style={[styles.bonus, item.last && styles.last, { backgroundColor: systemColors.secondaryGroupedBackground }]}
      >
        <View style={styles.row}>
          <Text emphasized variant="subheadline" style={styles.label}>
            {money(bonus.amountCents)}
            {rule ? ` · ${t(`target.${rule.target}`)} × ${rule.threshold * bonus.occurrence}` : ''}
          </Text>
          <Text variant="footnote" tone="secondary">
            {t(`status.${bonus.status}`)}
          </Text>
        </View>
        {bonus.reason ? (
          <Text variant="footnote" tone="secondary">
            {bonus.reason}
          </Text>
        ) : null}
        {bonus.paidAt ? (
          <Text variant="footnote" tone="secondary">
            {date.format(new Date(bonus.paidAt))}
          </Text>
        ) : null}
      </View>
    );
  }
  const { deal, totalPaid } = item;
  const [start, end] = [deal.startsAt, deal.endsAt].map((iso) => date.format(new Date(iso)));
  return (
    <View style={styles.deal}>
      <ReferralCard title={t('deal', { handle: deal.instagram })} continues={deal.bonuses.length > 0}>
        <Text variant="subheadline" tone="secondary">
          {t(`dealStatus.${deal.status}`)} · {start} – {end}
        </Text>
        <Text variant="headline">{t('budget', { paid: money(totalPaid), budget: money(deal.budgetCents) })}</Text>
        <Counts counts={deal.counts} />
        {deal.rules.map((rule) => {
          const current = deal.counts[rule.target] ?? 0;
          const next = Math.min(Math.floor(current / rule.threshold) + 1, rule.repeats);
          const target = t(`target.${rule.target}`);
          const reward = money(rule.amountCents);
          return (
            <Progress
              key={rule.id}
              current={current - rule.threshold * (next - 1)}
              goal={rule.threshold}
              label={
                rule.repeats === 1
                  ? t('milestone', { target, reward })
                  : t('recurring', { target, reward, interval: rule.threshold, limit: rule.threshold * rule.repeats })
              }
            />
          );
        })}
        {deal.bonuses.length ? <Text variant="headline">{t('bonuses')}</Text> : null}
      </ReferralCard>
    </View>
  );
});

const styles = StyleSheet.create({
  card: { ...cardCorners, gap: spacing[4], padding: spacing[4] },
  deal: { paddingTop: spacing[4] },
  continues: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  bonus: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
  last: { ...cardCorners, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  metric: { flexGrow: 1, flexBasis: 82 },
  progress: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], flexWrap: 'wrap' },
  label: { flexGrow: 1, flexShrink: 1 },
  track: { height: 6, borderRadius: borderRadius.full, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: borderRadius.full },
});
