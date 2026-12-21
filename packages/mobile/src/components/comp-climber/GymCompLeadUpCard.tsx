import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';
import type { CompLeadUp } from '../../lib/comps/comp-lead-up';
import { useCompTimeZone } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { CardActionRow } from '../CardActionRow';
import { Text } from '../Text';
import { compLeadUpLabel } from './comp-climber-text';

export type GymCompLeadUpCardProps = {
  comp: CompSummary;
  leadUp: CompLeadUp;
  onOpen: (comp: CompSummary) => void;
  /** "I'm in": opens the comp with the join sheet up. */
  onJoin: (comp: CompSummary) => void;
};

/**
 * The gym page's lead-up card (epic #8916, slice 7): the next comp a climber
 * can enter, from 6 days out, with "I'm in" at the card's trailing edge. The
 * card opens the comp. Staff get their setup rows instead.
 */
export const GymCompLeadUpCard = memo(function GymCompLeadUpCard({
  comp,
  leadUp,
  onOpen,
  onJoin,
}: GymCompLeadUpCardProps) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const timeZone = useCompTimeZone();
  const label = compLeadUpLabel(leadUp, t, i18n.language, timeZone);
  const primary = useMemo(
    () => ({ title: t('climber.join.action'), onPress: () => onJoin(comp), testID: `gym-comp-join-${comp.uuid}` }),
    [t, onJoin, comp],
  );
  return (
    <Card onPress={() => onOpen(comp)} accessibilityLabel={`${label}, ${comp.name}`} style={styles.card}>
      <View style={styles.body} testID={`gym-comp-lead-up-${comp.uuid}`}>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {label}
        </Text>
        <Text variant="headline">{comp.name}</Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {comp.boardName}
        </Text>
        {leadUp.stage === 'live' ? null : <CardActionRow primary={primary} />}
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  card: { padding: 0 },
  body: { padding: spacing[4], gap: spacing[1] },
});
