import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompLeadUp } from '../../../lib/comps/comp-lead-up';
import { useCompTimeZone } from '../../../lib/comps/comp-time-zone';
import { spacing } from '../../../theme/tokens';
import { Card } from '../../Card';
import { CardActionRow } from '../../CardActionRow';
import { compLeadUpLabel } from '../../comp-climber/comp-climber-text';
import { Text } from '../../Text';

/** The next comp on the climber's board, or the one that is on. */
export const HomeGymComp = memo(function HomeGymComp({ comp, onOpen }: { comp: CompLeadUp; onOpen: () => void }) {
  const { t } = useTranslation('feed');
  const { t: comps, i18n } = useTranslation('comps');
  const timeZone = useCompTimeZone();
  return (
    <Card>
      <Text variant="headline">{comp.name}</Text>
      <Text variant="subheadline" tone="secondary">
        {compLeadUpLabel(comp, comps, i18n.language, timeZone)}
      </Text>
      <View style={styles.action}>
        <CardActionRow
          primary={{
            title: t('mobile.home.sections.gym.seeComp'),
            variant: 'tonal',
            size: 'small',
            onPress: onOpen,
            accessibilityLabel: t('mobile.home.sections.gym.seeCompNamed', { comp: comp.name }),
          }}
        />
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({ action: { paddingTop: spacing[3] } });
