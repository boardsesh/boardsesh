import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { withAlpha } from '@boardsesh/velvet-tokens';
import type { EditorTab } from '../../lib/video-edit/editor-tabs';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { usePartNames } from './use-part-names';

/** Five words share the width, so they stop growing here. Held down, one shows large. */
const TAB_TEXT_SCALE = 1.3;
const ICONS: Record<EditorTab, IconName> = {
  trim: 'scissors',
  stickers: 'sticker',
  text: 'letters',
  layout: 'aspect',
  cover: 'photo',
};

type EditorTabBarProps = { tabs: readonly EditorTab[]; tab: EditorTab; onOpen: (tab: EditorTab) => void };

/** What can be changed, along the bottom. */
export const EditorTabBar = memo(function EditorTabBar({ tabs, tab, onOpen }: EditorTabBarProps) {
  const { t } = useTranslation('video');
  const names = usePartNames();
  return (
    <View style={styles.bar} accessibilityRole="tablist" accessibilityLabel={t('post.tools')}>
      {tabs.map((each) => {
        const isOpen = each === tab;
        const ink = isOpen ? storyColors.label : storyColors.secondaryLabel;
        return (
          <PressableSurface
            key={each}
            onPress={() => onOpen(each)}
            feedback="opacity"
            accessibilityRole="tab"
            accessibilityLabel={names[each]}
            accessibilityState={{ selected: isOpen }}
            style={[styles.tab, isOpen ? styles.open : null]}
          >
            <LargeContentViewer title={names[each]} onActivate={() => onOpen(each)}>
              <View style={styles.inside}>
                <Icon name={ICONS[each]} size={24} color={ink} maxFontSizeMultiplier={1} />
                <Text
                  variant="caption1"
                  color={ink}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={TAB_TEXT_SCALE}
                >
                  {names[each]}
                </Text>
              </View>
            </LargeContentViewer>
          </PressableSurface>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', gap: spacing[1] },
  tab: { flex: 1, minHeight: 60, borderRadius: 14, justifyContent: 'center' },
  open: { backgroundColor: withAlpha(storyColors.fill, 0.35) },
  inside: { alignItems: 'center', justifyContent: 'center', gap: spacing[1], paddingVertical: spacing[1] },
});
