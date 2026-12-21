import type { InstagramArtworkStyle } from '@boardsesh/graphql/operations';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { HighlightRequest } from '../../hooks/use-highlight-share';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { HighlightBoardThumbnail } from './HighlightBoardThumbnail';

export type HighlightStyle = InstagramArtworkStyle | 'none';

type Props = {
  request: HighlightRequest;
  reel: boolean;
  selected: HighlightStyle;
  disabled: boolean;
  onSelect: (style: HighlightStyle) => void;
};

const thumbnailSize = { width: 26, height: 36 };
const formats: HighlightStyle[] = ['card', 'beta', 'text', 'minimal', 'visual', 'none'];

// Use the local climb art and small layout samples. Only the selected format
// needs an online render, even for a private session or a long recap.
function Sample({ request: { target, climbFrames }, format }: { request: HighlightRequest; format: HighlightStyle }) {
  const { brandColors, systemColors } = useTheme();
  const card = format === 'card';
  const ink = card ? brandColors.onPrimary : systemColors.label;
  const line = <View style={[styles.line, { backgroundColor: ink }]} />;
  function content() {
    if (format === 'none') {
      return <Icon name="camera" size={22} color={ink} maxFontSizeMultiplier={1} />;
    }
    if (format === 'text') {
      return (
        <Text emphasized maxFontSizeMultiplier={1}>
          Aa
        </Text>
      );
    }
    if (format === 'minimal') {
      return (
        <>
          {line}
          <View style={[styles.shortLine, { backgroundColor: ink }]} />
        </>
      );
    }
    if (target.kind === 'climb' && climbFrames) {
      return <HighlightBoardThumbnail target={target} frames={climbFrames} size={thumbnailSize} />;
    }
    return (
      <Icon
        name={target.kind === 'playlist' || target.kind === 'climb' ? 'photo' : 'chart.bar'}
        size={22}
        color={ink}
        maxFontSizeMultiplier={1}
      />
    );
  }
  return (
    <View style={[styles.sample, { backgroundColor: card ? brandColors.primaryFill : systemColors.tertiaryFill }]}>
      {card && line}
      {content()}
      {(format === 'visual' || card) && line}
    </View>
  );
}

export function HighlightStyles({ request, reel, selected, disabled, onSelect }: Props) {
  const { t } = useTranslation('common');
  const { t: session } = useTranslation('session');
  const { brandColors } = useTheme();
  const labels = {
    card: t('mobile.highlightShare.card'),
    beta: t('mobile.highlightShare.board'),
    text: t('mobile.highlightShare.text'),
    minimal: t('mobile.highlightShare.minimal'),
    visual: t('mobile.highlightShare.visual'),
    none: session('mobile.betaVideos.noSticker'),
  };
  return (
    <View style={styles.picker} accessibilityLabel={t('mobile.highlightShare.format')}>
      {formats.map((format) => {
        if (format === 'none' && !(reel && request.target.kind === 'climb' && request.reelCaption)) {
          return null;
        }
        if (reel && format === 'card') {
          return null;
        }
        if (request.target.kind !== 'climb' && (format === 'beta' || format === 'text')) {
          return null;
        }
        const active = format === selected;
        return (
          <PressableSurface
            key={format}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={labels[format]}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(format)}
            style={styles.choice}
          >
            <View style={[styles.frame, active && { borderColor: brandColors.primary }]}>
              <Sample request={request} format={format} />
              {active && (
                <View style={[styles.check, { backgroundColor: brandColors.primaryFill }]}>
                  <Icon
                    name="check.small"
                    size={12}
                    weight="bold"
                    color={brandColors.onPrimary}
                    maxFontSizeMultiplier={1}
                  />
                </View>
              )}
            </View>
            <Text variant="caption1" style={styles.label} emphasized={active}>
              {labels[format]}
            </Text>
          </PressableSurface>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', rowGap: spacing[3] },
  choice: { flexBasis: 54, flexGrow: 1, maxWidth: 92, alignItems: 'center', gap: spacing[1] },
  frame: { padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: borderRadius.lg },
  sample: {
    width: 44,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
    borderRadius: borderRadius.md,
  },
  check: { position: 'absolute', right: -2, bottom: -2, padding: 3, borderRadius: borderRadius.full },
  label: { textAlign: 'center' },
  line: { width: 26, height: 3, borderRadius: 2 },
  shortLine: { width: 16, height: 3, borderRadius: 2 },
});
