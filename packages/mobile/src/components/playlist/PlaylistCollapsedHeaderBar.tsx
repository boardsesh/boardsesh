import { memo, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useCappedTextProps } from '../../hooks/use-capped-text-props';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { ProgressiveBlur } from '../ProgressiveBlur';
import { Text } from '../Text';

/** What the native back button takes, its screen margin included, and the least either side keeps. */
const SIDE_ROOM = 64;
/** Around the header buttons: the screen margin, iOS 26's glass on both sides of them, and a gap to the name. */
const BUTTONS_SURROUND = spacing[4] + spacing[3] + spacing[2];

const HELD_BLUR = { fadeLength: spacing[3], washOpacity: 0.6 };

type PlaylistCollapsedHeaderBarProps = {
  name: string;
  /** The status-bar inset, above the row with the name. */
  topInset: number;
  height: number;
  /** The width of the header's trailing buttons, room for ≡ included, 0 while there are none. */
  buttonsWidth: number;
  /** Keeps the blur strong behind the name too, on a page whose large words and pictures go under it. */
  isHeld?: boolean;
  /** Of the page under it, where nothing blurs and the colour isn't the scene's: `#rrggbb`. */
  pageColor?: string;
  /** Fades the bar in once the hero has scrolled away. */
  fadeStyle: ComponentProps<typeof Animated.View>['style'];
};

/**
 * The bar behind the transparent native header once the hero has scrolled away:
 * a progressive blur, as on the tabs, with the list's name. The name is centred
 * on the screen, as UIKit centres a title, as long as it fits there. A longer
 * one, or one beside three buttons, moves toward the back button, and is only
 * cut when the whole room between the two is not enough.
 */
export const PlaylistCollapsedHeaderBar = memo(function PlaylistCollapsedHeaderBar({
  name,
  topInset,
  height,
  buttonsWidth,
  isHeld = false,
  pageColor,
  fadeStyle,
}: PlaylistCollapsedHeaderBarProps) {
  const { systemColors } = useTheme();
  // The bar is as tall in every text size.
  const nameText = useCappedTextProps('headline', CHROME_LABEL_MAX_FONT_SCALE);
  // Set as `width` and never as `flexBasis`: React Native keeps the first basis a
  // view was laid out with, and the buttons are measured after that.
  const buttonsRoom = Math.max(SIDE_ROOM, buttonsWidth > 0 ? buttonsWidth + BUTTONS_SURROUND : 0);
  return (
    <Animated.View pointerEvents="none" style={[styles.bar, { height, paddingTop: topInset }, fadeStyle]}>
      <ProgressiveBlur style={StyleSheet.absoluteFill} {...(isHeld && HELD_BLUR)} solidColor={pageColor} />
      <View style={styles.row}>
        <View style={[styles.buttonsRoom, { width: buttonsRoom }]} />
        <Text
          variant="headline"
          numberOfLines={1}
          {...nameText}
          color={systemColors.label}
          style={[nameText.style, styles.name]}
        >
          {name}
        </Text>
        <View style={[styles.backRoom, { width: buttonsRoom }]} />
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1,
    overflow: 'hidden',
  },
  // Reversed, so that Yoga comes to the name before `backRoom`. The other way
  // round a name that has to be cut keeps its full width and is drawn under the
  // buttons. The order means nothing to a screen reader: only the name is text.
  row: {
    flex: 1,
    flexDirection: 'row-reverse',
    alignItems: 'center',
  },
  // As wide as the buttons' side, which is what centres the name. It gives way
  // long before the name does, down to the back button. A much larger number
  // costs Yoga, which counts in 32-bit floats, a point of the name's room.
  backRoom: {
    flexGrow: 1,
    flexShrink: 10_000,
    minWidth: SIDE_ROOM,
  },
  name: {
    flexShrink: 1,
    fontWeight: '600',
  },
  buttonsRoom: {
    flexGrow: 1,
    flexShrink: 0,
  },
});
