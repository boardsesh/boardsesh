// The words in the middle of a sheet's top bar.
//
// They stop growing where the rest of the bar does: beside buttons of one size, words at the largest accessibility
// size were cut after a few letters and a second line took a third of the screen. A long press shows them large
// instead, as on Apple's own bars. See "Top-bar buttons" in docs/design/mobile-chrome.md.
import { StyleSheet } from 'react-native';
import { useCappedTextProps } from '../hooks/use-capped-text-props';
import { useTheme } from '../providers/theme-provider';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../theme/typography';
import { LargeContentViewer } from './LargeContentViewer';
import { Text } from './Text';

type SheetTopBarTitleProps = {
  title: string;
  subtitle?: string;
  /** The subtitle takes the lines it needs instead of being cut. */
  wrapSubtitle: boolean;
  isAtStart: boolean;
};

export function SheetTopBarTitle({ title, subtitle, wrapSubtitle, isAtStart }: SheetTopBarTitleProps) {
  const { systemColors } = useTheme();
  const titleText = useCappedTextProps('headline', CHROME_LABEL_MAX_FONT_SCALE);
  const subtitleText = useCappedTextProps('footnote', CHROME_LABEL_MAX_FONT_SCALE);
  const alignment = isAtStart ? styles.atStart : styles.centred;
  return (
    <LargeContentViewer title={subtitle ? `${title}\n${subtitle}` : title} style={styles.words}>
      <Text
        variant="headline"
        {...titleText}
        numberOfLines={1}
        accessibilityRole="header"
        style={[titleText.style, alignment]}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          variant="footnote"
          {...subtitleText}
          color={systemColors.secondaryLabel}
          numberOfLines={wrapSubtitle ? undefined : 1}
          style={[subtitleText.style, alignment]}
        >
          {subtitle}
        </Text>
      ) : null}
    </LargeContentViewer>
  );
}

const styles = StyleSheet.create({
  // In a browser this view would grow to the length of its text and run over the actions.
  words: { maxWidth: '100%' },
  centred: { textAlign: 'center' },
  atStart: { textAlign: 'left' },
});
