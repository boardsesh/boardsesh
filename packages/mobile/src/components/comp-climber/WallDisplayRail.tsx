import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompCall, CompUpNow } from '@boardsesh/kiosk';
import type { WallDisplayCompModel } from '../../lib/comps/comp-screen-model';
import { useCompTimeZone } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { CompLives } from '../comp-setup/CompLives';
import { entrantLabel } from './comp-climber-text';
import { divisionStartLine, wallCallDetail, wallClimbLine, wallNextCategoryLine } from './wall-display-copy';

// The words beside the art on the wall display (#8971): the comp and the
// category, where the category stands, who is up, and the latest call.

const UpNowBlock = memo(function UpNowBlock({ upNow }: { upNow: CompUpNow }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  return (
    <View style={styles.upNow}>
      <Text variant="title3" color={systemColors.secondaryLabel}>
        {t('climber.screen.upNow')}
      </Text>
      <Text variant="largeTitle" numberOfLines={1} adjustsFontSizeToFit>
        {entrantLabel(upNow.entrant, t)}
      </Text>
      <View style={styles.livesRow}>
        <CompLives lives={upNow.lives} size={28} />
        <Text variant="title3" color={systemColors.secondaryLabel}>
          {t('climber.wall.attempt', { number: upNow.attempt })}
        </Text>
      </View>
      {upNow.next.map((name, index) => (
        <Text key={name.entrantUuid} variant="title2" numberOfLines={1}>
          {`${index === 0 ? t('climber.screen.next') : t('climber.screen.then')}: ${entrantLabel(name, t)}`}
        </Text>
      ))}
    </View>
  );
});

/** SENT, LIFE LOST, OUT, WINNER for six seconds; keyed on the call, so a new one replaces the last. */
const CallBand = memo(function CallBand({ call }: { call: CompCall }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const detail = wallCallDetail(call, t);
  const lives = call.kind === 'sent' || call.kind === 'life_lost' ? call.lives : null;
  return (
    <View
      style={[styles.call, { borderColor: systemColors.separator }]}
      accessibilityLiveRegion="polite"
      testID="wall-display-call"
    >
      <Text variant="title1">{t(`climber.call.${call.kind}`, { name: entrantLabel(call.entrant, t) })}</Text>
      {detail ? (
        <Text variant="title3" color={systemColors.secondaryLabel}>
          {detail}
        </Text>
      ) : null}
      {lives ? <CompLives lives={lives} size={22} /> : null}
    </View>
  );
});

/** What the category is doing now, a line or a block per state. */
function StateLines({ model }: { model: WallDisplayCompModel }) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const timeZone = useCompTimeZone();
  switch (model.kind) {
    case 'category_starting': {
      const firstClimb = Math.min(...model.divisions.map((division) => division.startClimb));
      return (
        <>
          <Text variant="title1">{t('climber.wall.toTheBoard')}</Text>
          {model.firstUp ? (
            <Text variant="title2">{t('climber.wall.firstUp', { name: entrantLabel(model.firstUp, t) })}</Text>
          ) : null}
          <Text variant="title3" color={systemColors.secondaryLabel}>
            {t('climber.wall.rules', { count: model.category.lives })}
          </Text>
          {model.divisions.map((division) => (
            <Text key={division.divisionUuid} variant="title3" color={systemColors.secondaryLabel}>
              {divisionStartLine(division, firstClimb, t)}
            </Text>
          ))}
        </>
      );
    }
    case 'climb_live':
      return (
        <>
          <Text variant="title1">{wallClimbLine(model.climb, t)}</Text>
          {model.climbIsLive ? null : (
            <Text variant="title2" color={systemColors.secondaryLabel}>
              {t('climber.wall.nextSoon')}
            </Text>
          )}
          {model.climbIsLive && model.upNow ? <UpNowBlock upNow={model.upNow} /> : null}
        </>
      );
    case 'break':
      return (
        <>
          <Text variant="title2">{t('climber.screen.break')}</Text>
          {model.resumeClimbNumber === null ? null : (
            <Text variant="title3" color={systemColors.secondaryLabel}>
              {t('climber.wall.backAt', { position: model.resumeClimbNumber })}
            </Text>
          )}
        </>
      );
    case 'category_finished':
      return (
        <>
          <Text variant="title1">{t('climber.screen.between', { category: model.category.name })}</Text>
          <Text variant="title3" color={systemColors.secondaryLabel}>
            {wallNextCategoryLine(model.nextCategory, t, i18n.language, timeZone)}
          </Text>
        </>
      );
    case 'comp_finished':
      return <Text variant="title1">{t('climber.screen.finished')}</Text>;
    default:
      return null;
  }
}

export const WallDisplayRail = memo(function WallDisplayRail({ model }: { model: WallDisplayCompModel }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  return (
    <View style={styles.rail}>
      <Text variant="title2" color={systemColors.secondaryLabel}>
        {model.heading.compName}
      </Text>
      <Text variant="largeTitle" accessibilityRole="header">
        {model.kind === 'comp_finished'
          ? t('climber.screen.results')
          : t('climber.categoryLine', { name: model.category.name, angle: model.category.angle })}
      </Text>
      <StateLines model={model} />
      {model.call ? <CallBand key={model.call.key} call={model.call} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  rail: { flex: 1, minWidth: 0, gap: spacing[3] },
  upNow: { gap: spacing[2], marginTop: spacing[3] },
  livesRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  call: { borderWidth: 2, borderRadius: borderRadius.lg, padding: spacing[4], marginTop: spacing[3], gap: spacing[2] },
});
