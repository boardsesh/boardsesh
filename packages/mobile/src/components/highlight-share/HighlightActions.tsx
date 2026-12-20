import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InsetGroupedList } from '../InsetGroupedList';

export type Destination = 'story' | 'reel' | 'save';

type Props = {
  climb: boolean;
  available?: { story: boolean; reel: boolean };
  copied: boolean;
  onCopy?: () => void;
  onShare: () => void;
  onChoose: (destination: Destination) => void;
};

function InstagramTile({ reel }: { reel: boolean }) {
  const { brandColors } = useTheme();
  const ink = brandColors.onPrimary;
  return (
    <Svg width={30} height={30} viewBox="0 0 30 30">
      <Defs>
        <LinearGradient id="story" x1="0" y1="1" x2="0.8" y2="0">
          <Stop offset="0" stopColor="#FFD05E" />
          <Stop offset="0.3" stopColor="#FF592E" />
          <Stop offset="0.6" stopColor="#E11F72" />
          <Stop offset="1" stopColor="#9333D9" />
        </LinearGradient>
      </Defs>
      <Rect width={30} height={30} rx={8} fill={reel ? '#111115' : 'url(#story)'} />
      <Rect x={6} y={6} width={18} height={18} rx={5} stroke={ink} strokeWidth={1.8} fill="none" />
      {reel ? (
        <>
          <Path d="M6 11h18M11 6l3 5m3-5 3 5" stroke={ink} strokeWidth={1.6} />
          <Path d="M13.5 14L19 17.4 13.5 21Z" fill={ink} />
        </>
      ) : (
        <>
          <Circle cx={15} cy={15} r={4.3} stroke={ink} strokeWidth={1.8} fill="none" />
          <Circle cx={20.3} cy={9.8} r={1.2} fill={ink} />
        </>
      )}
    </Svg>
  );
}

function ActionTile({ icon }: { icon: 'link' | 'check.small' | 'share' | 'photo' }) {
  const { brandColors, systemColors } = useTheme();
  const primary = icon === 'link' || icon === 'check.small';
  return (
    <View style={[styles.tile, { backgroundColor: primary ? brandColors.primaryFill : systemColors.tertiaryFill }]}>
      <Icon
        name={icon}
        size={19}
        maxFontSizeMultiplier={1}
        color={primary ? brandColors.onPrimary : systemColors.label}
      />
    </View>
  );
}

const row = { artSize: 'compact', titleVariant: 'body' } as const;

export function HighlightActions({ climb, available, copied, onCopy, onShare, onChoose }: Props) {
  const { t } = useTranslation('common');
  return (
    <>
      <InsetGroupedList separatorInset="compact">
        {onCopy && (
          <ArtRow
            {...row}
            art={<ActionTile icon={copied ? 'check.small' : 'link'} />}
            title={copied ? t('mobile.highlightShare.copied') : t('mobile.highlightShare.copy')}
            onPress={onCopy}
          />
        )}
        <ArtRow
          {...row}
          art={<ActionTile icon="share" />}
          title={onCopy ? t('mobile.highlightShare.link') : t('mobile.highlightShare.more')}
          onPress={onShare}
        />
      </InsetGroupedList>
      <InsetGroupedList separatorInset="compact">
        {available?.story && (
          <ArtRow
            {...row}
            art={<InstagramTile reel={false} />}
            title={t('mobile.highlightShare.story')}
            accessory="chevron"
            onPress={() => onChoose('story')}
          />
        )}
        {available?.reel && (
          <ArtRow
            {...row}
            art={<InstagramTile reel />}
            title={t('mobile.highlightShare.instagramReel')}
            accessory="chevron"
            onPress={() => onChoose('reel')}
          />
        )}
        <ArtRow
          {...row}
          art={<ActionTile icon="photo" />}
          title={climb ? t('mobile.highlightShare.exportClimb') : t('mobile.highlightShare.saveImage')}
          accessory="chevron"
          onPress={() => onChoose('save')}
        />
      </InsetGroupedList>
    </>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: 30,
    height: 30,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
