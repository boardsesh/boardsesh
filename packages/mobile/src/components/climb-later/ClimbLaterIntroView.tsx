import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ClimbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';

const CHANGE_GLYPH = 48;
const ARROW_GLYPH = 24;
const LINE_GLYPH = 22;

export function ClimbLaterIntroTopBar({ onClose, onSeeList }: { onClose: () => void; onSeeList: () => void }) {
  const { t } = useTranslation('common');
  return (
    <SheetTopBar
      title={t('climbLater.title')}
      leading={{ kind: 'close', onPress: onClose }}
      trailing={{ kind: 'forward', label: t('climbLater.intro.seeList'), onPress: onSeeList, prominent: true }}
    />
  );
}

/** The sheet's headline, which also names the sheet to a screen reader. */
export function useClimbLaterIntroTitle(content: ClimbLaterIntroContent): string {
  const { t } = useTranslation('common');
  return content.kind === 'none' ? t('climbLater.intro.titleNoFavorites') : t('climbLater.intro.title');
}

/**
 * Favorites are now Climb later: the heart that became a bookmark, and what that
 * means for the climber's list (#6002). Still, with nothing to animate.
 */
export function ClimbLaterIntroView({ content }: { content: ClimbLaterIntroContent }) {
  const { t } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const title = useClimbLaterIntroTitle(content);
  return (
    <View style={styles.page} testID="climb-later-intro">
      {/* The first line says the same in words. */}
      <View style={styles.change} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon name="favorite.fill" size={CHANGE_GLYPH} color={systemColors.secondaryLabel} />
        <Icon name="arrow.right" size={ARROW_GLYPH} color={systemColors.secondaryLabel} />
        <Icon name="saved.fill" size={CHANGE_GLYPH} color={brandColors.primary} />
      </View>
      <Text variant="title2" accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <View style={styles.lines}>
        <Line icon="save">
          {content.kind === 'none' ? t('climbLater.intro.bookmarkNoFavorites') : t('climbLater.intro.bookmark')}
        </Line>
        {content.kind === 'counted' ? (
          <Line icon="queue">{t('climbLater.intro.allThereCount', { count: content.climbs })}</Line>
        ) : null}
        {content.kind === 'unknown' ? <Line icon="queue">{t('climbLater.intro.allThere')}</Line> : null}
        <Line icon="tick">{t('climbLater.intro.sentStay')}</Line>
        {/* Their old hearts are here now, so an emptier Liked Climbs is no loss. */}
        <Line icon="star">{t('climbLater.intro.likedClimbs')}</Line>
        {/* A fifth line would crowd the sheet: only the version without a line on favorites has room. */}
        {content.kind === 'none' ? <Line icon="lock">{t('climbLater.intro.onlyYou')}</Line> : null}
      </View>
    </View>
  );
}

function Line({ icon, children }: { icon: IconName; children: string }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.line}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon name={icon} size={LINE_GLYPH} color={systemColors.secondaryLabel} />
      </View>
      <Text variant="body" style={styles.lineText}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing[6], paddingTop: spacing[4], paddingBottom: spacing[6], gap: spacing[4] },
  change: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[4] },
  title: { textAlign: 'center' },
  lines: { gap: spacing[4], paddingTop: spacing[2] },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  lineText: { flex: 1, minWidth: 0 },
});
