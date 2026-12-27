import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export type Destination = 'story' | 'reel' | 'save';

type Props = {
  climb: boolean;
  available?: { story: boolean; reel: boolean };
  copied: boolean;
  onCopy?: () => void;
  onShare: () => void;
  onChoose: (destination: Destination) => void;
};

const diameter = 56;

function InstagramIcon({ reel }: { reel: boolean }) {
  const { brandColors, systemColors } = useTheme();
  return (
    <Svg width={diameter} height={diameter} viewBox="0 0 56 56">
      {!reel && (
        <Defs>
          <RadialGradient id="story" cx="25%" cy="100%" rx="110%" ry="110%">
            <Stop offset="0.03" stopColor="#FFD05E" />
            <Stop offset="0.27" stopColor="#FF592E" />
            <Stop offset="0.5" stopColor="#E11F72" />
            <Stop offset="0.72" stopColor="#B02DC9" />
            <Stop offset="1" stopColor="#5E54EB" />
          </RadialGradient>
        </Defs>
      )}
      <Circle
        cx={28}
        cy={28}
        r={27.5}
        fill={reel ? '#111115' : 'url(#story)'}
        stroke={reel ? systemColors.separator : 'none'}
      />
      <Path
        fill="none"
        stroke={brandColors.onPrimary}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        d={
          reel
            ? 'M24 18h8q6 0 6 6v8q0 6-6 6h-8q-6 0-6-6v-8q0-6 6-6ZM18 24h20M22 18l3.5 6m3-6 3.5 6M26.5 28l5 3-5 3Z'
            : 'M23 17h10q6 0 6 6v10q0 6-6 6H23q-6 0-6-6V23q0-6 6-6ZM33 28a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM34.5 21.5h.25'
        }
      />
    </Svg>
  );
}

type ShortcutProps = {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  children: ReactNode;
};

function Shortcut({ label, accessibilityLabel, onPress, children }: ShortcutProps) {
  const { fontScale } = useWindowDimensions();
  return (
    <PressableSurface
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={[styles.shortcut, { flexBasis: Math.max(diameter + spacing[2], 60 * fontScale) }]}
    >
      {children}
      <Text variant="footnote" style={styles.label}>
        {label}
      </Text>
    </PressableSurface>
  );
}

export function HighlightActions({ climb, available, copied, onCopy, onShare, onChoose }: Props) {
  const { t } = useTranslation('common');
  const { brandColors, systemColors } = useTheme();
  const surface = { backgroundColor: systemColors.tertiaryFill };
  const exportLabel = climb ? t('mobile.highlightShare.exportClimb') : t('mobile.highlightShare.saveImage');
  return (
    <View style={styles.menu}>
      <View style={styles.shortcuts}>
        {onCopy && (
          <Shortcut
            label={copied ? t('mobile.highlightShare.copied') : t('mobile.highlightShare.copy')}
            onPress={onCopy}
          >
            <View style={[styles.disk, { backgroundColor: brandColors.primaryFill }]}>
              <Icon
                name={copied ? 'check.small' : 'link'}
                size={25}
                color={brandColors.onPrimary}
                maxFontSizeMultiplier={1}
              />
            </View>
          </Shortcut>
        )}
        <Shortcut label={onCopy ? t('mobile.highlightShare.link') : t('mobile.highlightShare.more')} onPress={onShare}>
          <View style={[styles.disk, surface]}>
            <Icon name="share" size={25} color={systemColors.label} maxFontSizeMultiplier={1} />
          </View>
        </Shortcut>
        {available?.story && (
          <Shortcut
            label={t('mobile.highlightShare.shortStory')}
            accessibilityLabel={t('mobile.highlightShare.story')}
            onPress={() => onChoose('story')}
          >
            <InstagramIcon reel={false} />
          </Shortcut>
        )}
        {available?.reel && (
          <Shortcut
            label={t('mobile.highlightShare.reel')}
            accessibilityLabel={t('mobile.highlightShare.instagramReel')}
            onPress={() => onChoose('reel')}
          >
            <InstagramIcon reel />
          </Shortcut>
        )}
      </View>
      <PressableSurface
        accessibilityLabel={exportLabel}
        style={[styles.exportRow, surface]}
        onPress={() => onChoose('save')}
      >
        <Svg width={22} height={22} viewBox="0 0 24 24">
          <Path
            fill="none"
            stroke={systemColors.label}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 14V7q0-4-4-4H7Q3 3 3 7v10q0 4 4 4h7m7-7q0 1.5-3 4t-4 3v-4q0-3 3-3ZM7 11V9m5 2V9m-5 5q1.8 2 4 1"
          />
        </Svg>
        <Text variant="callout" style={styles.exportLabel}>
          {exportLabel}
        </Text>
        <NavigationChevron color={systemColors.secondaryLabel} maxFontSizeMultiplier={1} />
      </PressableSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: { gap: spacing[5], paddingTop: spacing[3], paddingBottom: spacing[4] },
  shortcuts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing[4],
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  shortcut: {
    alignItems: 'center',
    gap: spacing[2],
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: 140,
    borderRadius: borderRadius.xl,
    overflow: 'hidden',
  },
  disk: {
    width: diameter,
    height: diameter,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { textAlign: 'center' },
  exportRow: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    marginHorizontal: spacing[4],
    borderRadius: borderRadius.xl,
    overflow: 'hidden',
  },
  exportLabel: { flex: 1 },
});
