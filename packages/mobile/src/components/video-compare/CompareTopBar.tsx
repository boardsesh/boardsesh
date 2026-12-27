import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import type { AppMenuAction } from '../AppMenu.types';
import { ChromeIconButton } from '../ChromeIconButton';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from './CompareText';

export type CompareMenuAction = AppMenuAction & { onSelect: () => void };

export type CompareTopBarProps = {
  title: string;
  /** Grade and angle, on their own line so a long climb name never cuts the grade. */
  subtitle: string | null;
  menu: CompareMenuAction[];
  /** The button for sharing, left of the menu. */
  share?: ReactNode;
  onClose: () => void;
};

export const CompareTopBar = memo(function CompareTopBar({
  title,
  subtitle,
  menu,
  share,
  onClose,
}: CompareTopBarProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  return (
    <View style={styles.bar}>
      <View style={[styles.side, share ? styles.wide : null]}>
        <ChromeIconButton icon="close" onPress={onClose} accessibilityLabel={common('actions.close')} />
      </View>
      <View style={styles.titles} accessible accessibilityRole="header">
        <CompareText variant="headline" color={storyColors.label} numberOfLines={1}>
          {title}
        </CompareText>
        {subtitle ? (
          <CompareText variant="footnote" color={storyColors.secondaryLabel} numberOfLines={1}>
            {subtitle}
          </CompareText>
        ) : null}
      </View>
      <View style={[styles.side, share ? styles.wide : null, styles.trailing]}>
        {share}
        {menu.length > 0 ? (
          <AppMenu
            iconName="more"
            accessibilityLabel={t('compare.options')}
            actions={menu}
            onSelectIndex={(index) => menu[index]?.onSelect()}
          />
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    minHeight: SHEET_TOP_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
  },
  side: { width: 48 },
  /** As much on both sides, so the title stays in the middle. */
  wide: { width: 96 },
  trailing: { flexDirection: 'row', justifyContent: 'flex-end' },
  titles: { flex: 1, alignItems: 'center' },
});
