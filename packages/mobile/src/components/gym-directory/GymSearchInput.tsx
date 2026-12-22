import { StyleSheet, View } from 'react-native';
import { AccessibleTextInput } from '../AccessibleTextInput';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { borderRadius, spacing } from '../../theme/tokens';

export type GymSearchInputProps = {
  text: string;
  /** The placeholder, also the field's accessibility label. */
  label: string;
  /** A picked place's label is selected on focus, so typing replaces it. */
  selectTextOnFocus: boolean;
  /** A lookup (the OS geocoder) is running. */
  busy: boolean;
  /** Shows the ✕ that empties the field. */
  showClear: boolean;
  clearLabel: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onClear: () => void;
};

/** The gym search's text row: magnifier, field, spinner and ✕. Its suggestions are the caller's. */
export function GymSearchInput({
  text,
  label,
  selectTextOnFocus,
  busy,
  showClear,
  clearLabel,
  onChangeText,
  onSubmit,
  onFocus,
  onBlur,
  onClear,
}: GymSearchInputProps) {
  const { systemColors } = useTheme();
  const styles = useTypographyStyles(createStyles);
  return (
    <View style={[styles.field, { backgroundColor: systemColors.background, borderColor: systemColors.separator }]}>
      <Icon name="search" size={18} color={systemColors.secondaryLabel} />
      <AccessibleTextInput
        value={text}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        onFocus={onFocus}
        onBlur={onBlur}
        selectTextOnFocus={selectTextOnFocus}
        placeholder={label}
        accessibilityLabel={label}
        placeholderTextColor={systemColors.tertiaryLabel}
        style={[styles.input, { color: systemColors.label }]}
        autoCorrect={false}
        returnKeyType="search"
        testID="gym-search-input"
      />
      {busy ? <ActivityIndicator /> : null}
      {showClear ? (
        <PressableSurface onPress={onClear} hitSlop={8} accessibilityLabel={clearLabel}>
          <Icon name="close" size={18} color={systemColors.secondaryLabel} />
        </PressableSurface>
      ) : null}
    </View>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing[2],
      paddingHorizontal: spacing[3],
      minHeight: 44,
      borderRadius: borderRadius.lg,
      borderWidth: StyleSheet.hairlineWidth,
    },
    input: { flex: 1, fontSize: textStyles.callout.fontSize },
  });
