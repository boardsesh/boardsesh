import type { ReactNode } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { Text } from './Text';
import { sectionHeaderText } from './section-header-text';
import { useTheme } from '../providers/theme-provider';

type SectionHeaderTextProps = {
  children: ReactNode;
  /** Layout only (margins, padding). The type, weight and colour are the header's own. */
  style?: StyleProp<TextStyle>;
};

/**
 * The words of a section header without `SectionHeader`'s padding, action or
 * disclosure, for lists and sheets that set their own inset. Sentence case:
 * write the catalog string the way it should read, never transform it.
 */
export function SectionHeaderText({ children, style }: SectionHeaderTextProps) {
  const { systemColors, m3, variant } = useTheme();
  const headerText = sectionHeaderText(variant, {
    secondaryLabel: systemColors.secondaryLabel,
    onSurfaceVariant: m3.onSurfaceVariant,
  });
  return (
    <Text
      variant={headerText.textVariant}
      color={headerText.color}
      accessibilityRole="header"
      style={[{ fontWeight: headerText.fontWeight }, style]}
    >
      {children}
    </Text>
  );
}
