import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton, useChromeIconButtonSize } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { TransportSound } from '../video-compare/CompareTransport';
import { overVideo } from './over-video';
import { useFade } from './use-fade';

type PageTopProps = {
  top: number;
  menu?: CompareMenuAction[];
  /** Null where there is nothing to hear. */
  sound?: TransportSound | null;
  /** Under a finger that holds or drags there is only footage. */
  isAway?: boolean;
  onClose: () => void;
};

/** ✕, the sound and ⋯, in the same place on every page. */
export function PageTop({ top, menu = [], sound = null, isAway = false, onClose }: PageTopProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const fadeStyle = useFade(isAway);
  const size = useChromeIconButtonSize();
  return (
    <Animated.View
      style={[
        styles.top,
        { top, left: insets.left + 16, right: insets.right + 16 },
        isAway ? styles.untouchable : null,
        fadeStyle,
      ]}
    >
      <ChromeIconButton
        icon="close"
        onPress={onClose}
        accessibilityLabel={common('actions.close')}
        color={storyColors.progress}
        style={overVideo.circle}
      />
      <View style={styles.trailing}>
        {sound ? (
          <ChromeIconButton
            icon={sound.isOn ? 'sound.on' : 'sound.off'}
            onPress={() => {
              hapticSelection();
              sound.onToggle();
            }}
            accessibilityLabel={sound.isOn ? t('player.soundOff') : t('player.soundOn')}
            role="action"
            color={storyColors.progress}
            style={overVideo.circle}
          />
        ) : null}
        {menu.length > 0 ? (
          <View style={[styles.menu, { width: size, height: size, borderRadius: size / 2 }, overVideo.circle]}>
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
    </Animated.View>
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
  untouchable: { pointerEvents: 'none' },
  trailing: { flexDirection: 'row', gap: spacing[2], pointerEvents: 'box-none' },
  menu: { alignItems: 'center', justifyContent: 'center' },
});
