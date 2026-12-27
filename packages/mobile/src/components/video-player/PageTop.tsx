import type { ReactNode } from 'react';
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
import { VideoPill } from './VideoPill';

/** What a climber's own private video has in its bar on top of ✕ and ⋯. */
export type PageTopExtras = {
  /** ‹ for a page that came out of a list. ✕ otherwise. */
  leading?: 'close' | 'back';
  /** Which one of several it is. Not together with `after`, which leaves no room for it. */
  title?: string;
  /** One button in front of the sound, such as Undo. */
  before?: ReactNode;
  /** After ⋯, for the one thing to do with it. */
  after?: ReactNode;
};

type PageTopProps = PageTopExtras & {
  top: number;
  menu?: CompareMenuAction[];
  /** Null where there is nothing to hear. */
  sound?: TransportSound | null;
  /** Under a finger that holds or drags there is only footage. */
  isAway?: boolean;
  onClose: () => void;
};

/** ✕, the sound and ⋯, in the same place on every page. */
export function PageTop({
  top,
  menu = [],
  sound = null,
  isAway = false,
  onClose,
  leading = 'close',
  title,
  before = null,
  after = null,
}: PageTopProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const fadeStyle = useFade(isAway);
  const size = useChromeIconButtonSize();
  const beside = size + spacing[2];
  const trailing = [before, sound, menu.length > 0].filter(Boolean).length;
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
        icon={leading}
        onPress={onClose}
        accessibilityLabel={leading === 'back' ? common('actions.back') : common('actions.close')}
        color={storyColors.progress}
        style={overVideo.circle}
      />
      {title ? (
        // With nothing on the other side it is in the middle of the page.
        <View style={[styles.title, { left: beside, right: Math.max(1, trailing) * beside }]} testID="page-title">
          <VideoPill words={title} variant="footnote" numeric numberOfLines={1} isReadOut />
        </View>
      ) : null}
      <View style={styles.trailing}>
        {before}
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
        {after}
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
  /** In the middle of what the buttons leave free, so it is never under one. */
  title: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], pointerEvents: 'box-none' },
  menu: { alignItems: 'center', justifyContent: 'center' },
});
