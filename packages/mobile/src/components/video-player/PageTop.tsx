import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { CompareText } from '../video-compare/CompareText';
import { overVideo } from './over-video';

/** What a climber's own private video has in its bar on top of ✕ and ⋯. */
export type PageTopExtras = {
  /** ‹ for a page that came out of a list. ✕ otherwise. */
  leading?: 'close' | 'back';
  /** Which one of several it is. */
  title?: string;
  /** In front of ⋯, such as Undo. */
  before?: ReactNode;
  /** After ⋯, for the one thing to do with it. */
  after?: ReactNode;
};

type PageTopProps = PageTopExtras & { top: number; menu?: CompareMenuAction[]; onClose: () => void };

/** ✕ and ⋯, in the same place on every page. */
export function PageTop({
  top,
  menu = [],
  onClose,
  leading = 'close',
  title,
  before = null,
  after = null,
}: PageTopProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.top, { top, left: insets.left + 16, right: insets.right + 16 }]}>
      <ChromeIconButton
        icon={leading}
        onPress={onClose}
        accessibilityLabel={leading === 'back' ? common('actions.back') : common('actions.close')}
        color={storyColors.progress}
        style={overVideo.circle}
      />
      {title ? (
        <View style={styles.title}>
          <CompareText variant="headline" numeric color={storyColors.label} numberOfLines={1} style={overVideo.words}>
            {title}
          </CompareText>
        </View>
      ) : null}
      <View style={styles.trailing}>
        {before}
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
        {after}
      </View>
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
  /** Centred on the page whatever stands on either side. */
  title: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 8, pointerEvents: 'box-none' },
  menu: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
