import { StyleSheet, View, type ColorValue } from 'react-native';
import type { Climb } from '@boardsesh/queue';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { spacing } from '../../theme/tokens';
import { useCappedTextProps } from '../../hooks/use-capped-text-props';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Text } from '../Text';
import { MarqueeText } from '../MarqueeText';
import { DraftChip } from '../DraftChip';
import { AccessoryClimbThumbnail } from './AccessoryClimbThumbnail';
import { AccessoryConnectionBadge } from './AccessoryConnectionBadge';
import type { BoardConnectionBadgeVisual } from './board-control-indicator-state';
import { ACCESSORY_LABEL_TRAILING_PADDING, ACCESSORY_THUMBNAIL_GAP } from './mini-player-controls';

type AccessoryClimbLabelProps = {
  climb: Climb;
  labelColor: ColorValue;
  bylineColor: ColorValue;
  byline: string | null;
  thumbnailSize: number | null;
  boardConfig: BoardConfig | null;
  connectionBadge: BoardConnectionBadgeVisual | null;
  /** A wide bar sets the name in body (17pt), as Music's iPad bar does; subheadline elsewhere. */
  nameVariant: 'subheadline' | 'body';
};

/**
 * Thumbnail, then the name over a byline, like a song over its artist in Apple
 * Music's platter: "V4 · 7.7k sends", or the rating when nobody has sent it.
 */
export function AccessoryClimbLabel({
  climb,
  labelColor,
  bylineColor,
  byline,
  thumbnailSize,
  boardConfig,
  connectionBadge,
  nameVariant,
}: AccessoryClimbLabelProps) {
  const nameText = useCappedTextProps(nameVariant, CHROME_LABEL_MAX_FONT_SCALE);
  const { style: bylineCap, ...bylineText } = useCappedTextProps('footnote', CHROME_LABEL_MAX_FONT_SCALE);
  return (
    <View style={styles.labelInner}>
      {thumbnailSize !== null ? (
        // The connection mark rides the artwork's corner, so it costs the name no
        // width in the 44pt collapsed platter.
        <View style={{ width: thumbnailSize, height: thumbnailSize }}>
          <AccessoryClimbThumbnail climb={climb} boardConfig={boardConfig} size={thumbnailSize} />
          <AccessoryConnectionBadge visual={connectionBadge} />
        </View>
      ) : null}
      <View style={styles.titleBlock}>
        <View style={styles.titleLine}>
          {/* Scrolls a long name when it overflows (Reduce-Motion-gated). Falls
              back to tail-ellipsis when it fits or motion is off. */}
          <MarqueeText
            active
            variant={nameVariant}
            color={labelColor}
            {...nameText}
            style={styles.name}
            textStyle={[nameText.style, styles.nameText]}
          >
            {climb.name}
          </MarqueeText>
          {/* A draft is missing from the Climbs list; the bar says why (#5954).
              The name beside it absorbs the truncation. */}
          {climb.is_draft === true ? (
            <DraftChip maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE} testID="accessory-climb-draft" />
          ) : null}
        </View>
        {byline ? (
          <Text
            variant="footnote"
            color={bylineColor}
            numberOfLines={1}
            {...bylineText}
            style={[bylineCap, styles.bylineText]}
          >
            {byline}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  labelInner: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: ACCESSORY_THUMBNAIL_GAP,
    paddingEnd: ACCESSORY_LABEL_TRAILING_PADDING,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: spacing[2],
  },
  name: {
    flex: 1,
    minWidth: 0,
  },
  nameText: {
    fontWeight: '500',
  },
  bylineText: {
    fontVariant: ['tabular-nums'],
  },
});
