import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  referralAchievements,
  type ReferralCounts,
  type ReferralDashboard,
  type ReferralDeal,
} from '@boardsesh/shared-schema/referrals';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { Text } from '../Text';

export function ReferralCard({ title, children }: { title: string; children: ReactNode }) {
  const { systemColors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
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
        {referralAchievements.map(({ key, target, threshold }) => (
          <Progress key={key} label={t(`achievement.${key}`)} current={counts[target]} goal={threshold} />
        ))}
        <Text variant="footnote" tone="secondary">
          {t('contribution')}
        </Text>
      </ReferralCard>
    </>
  );
}

export function CreatorDeal({ deal }: { deal: ReferralDeal }) {
  const { t, i18n } = useTranslation('referralMobile');
  const date = new Intl.DateTimeFormat(i18n.language, { timeZone: 'UTC' });
  const [start, end] = [deal.startsAt, deal.endsAt].map((iso) => date.format(new Date(iso)));
  const format = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: deal.currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const money = (cents: number) => format.format(cents / 100);
  const totalPaid = deal.bonuses.reduce((total, bonus) => total + (bonus.status === 'paid' ? bonus.amountCents : 0), 0);
  const thresholds = new Map(deal.rules.map((rule) => [rule.id, rule]));
  return (
    <ReferralCard title={t('deal', { handle: deal.instagram })}>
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
      {deal.bonuses.map((bonus) => {
        const rule = thresholds.get(bonus.ruleId);
        return (
          <View key={bonus.id} style={styles.progress}>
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
      })}
    </ReferralCard>
  );
}

const styles = StyleSheet.create({
  card: { ...cardCorners, gap: spacing[4], padding: spacing[4] },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  metric: { flexGrow: 1, flexBasis: 82 },
  progress: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], flexWrap: 'wrap' },
  label: { flexGrow: 1, flexShrink: 1 },
  track: { height: 6, borderRadius: borderRadius.full, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: borderRadius.full },
});
