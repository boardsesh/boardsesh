import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { overVideo } from './over-video';

type PageTopProps = { top: number; menu?: CompareMenuAction[]; onClose: () => void };

/** ✕ and ⋯, in the same place on every page. */
export function PageTop({ top, menu = [], onClose }: PageTopProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.top, { top, left: insets.left + 16, right: insets.right + 16 }]}>
      <ChromeIconButton
        icon="close"
        onPress={onClose}
        accessibilityLabel={common('actions.close')}
        color={storyColors.progress}
        style={overVideo.circle}
      />
      {menu.length > 0 ? (
        <View style={[styles.menu, overVideo.circle]}>
          <AppMenu
            iconName="more"
            iconAppearance="plain"
            iconColor={storyColors.progress}
            accessibilityLabel={t('compare.options')}
            actions={menu}
            onSelectIndex={(index) => menu[index]?.onSelect()}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  /** First for a screen reader, and still in front of the video. */
  top: {
    position: 'absolute',
    zIndex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    pointerEvents: 'box-none',
  },
  menu: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
