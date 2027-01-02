import { type ComponentProps, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { AccessibleTextInput as TextInput } from '../AccessibleTextInput';
import { Text } from '../Text';

/** The scrolling body of a form, lifted over the keyboard on iOS. */
export function FormScroll({ children, testID }: { children: ReactNode; testID?: string }) {
  const headerHeight = useHeaderHeight();
  const bottomChrome = useBottomChromeMetrics();
  return (
    <KeyboardAvoidingView
      keyboardVerticalOffset={headerHeight}
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingBottom: bottomChrome.scrollBottomPadding + spacing[4] }]}
        keyboardShouldPersistTaps="handled"
        testID={testID}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** A footnote under a field or group, in secondary label. */
export function FormFootnote({ children, tone = 'secondary' }: { children: string; tone?: 'secondary' | 'error' }) {
  const { systemColors } = useTheme();
  return (
    <Text
      variant="footnote"
      color={tone === 'error' ? systemColors.error : systemColors.secondaryLabel}
      style={styles.footnote}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
    >
      {children}
    </Text>
  );
}

type FormTextFieldProps = Omit<ComponentProps<typeof TextInput>, 'style'> & {
  label: string;
  /** "12/16" at the trailing edge of the label, red once over. */
  counter?: { used: number; max: number; over: boolean };
  hint?: string;
  error?: string | null;
  multiline?: boolean;
};

/** A labelled text field on the raised input surface. */
export function FormTextField({ label, counter, hint, error, multiline, ...inputProps }: FormTextFieldProps) {
  const fieldStyles = useTypographyStyles(createFieldStyles);
  const { systemColors } = useTheme();
  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.label}>
          {label}
        </Text>
        {counter ? (
          <Text
            variant="footnote"
            color={counter.over ? systemColors.error : systemColors.secondaryLabel}
            accessibilityLiveRegion="polite"
          >
            {`${counter.used}/${counter.max}`}
          </Text>
        ) : null}
      </View>
      <TextInput
        placeholderTextColor={systemColors.tertiaryLabel}
        accessibilityLabel={label}
        multiline={multiline}
        {...inputProps}
        style={[
          fieldStyles.input,
          multiline ? fieldStyles.multiline : null,
          {
            color: systemColors.label,
            borderColor: error ? systemColors.error : systemColors.separator,
            backgroundColor: systemColors.secondaryBackground,
          },
        ]}
      />
      {error ? <FormFootnote tone="error">{error}</FormFootnote> : null}
      {!error && hint ? <FormFootnote>{hint}</FormFootnote> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing[4], gap: spacing[4] },
  field: { gap: spacing[1] },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  label: { textTransform: 'uppercase', flexShrink: 1 },
  footnote: { marginTop: spacing[1] },
});

const createFieldStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    input: {
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[3],
      borderRadius: borderRadius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      fontSize: textStyles.body.fontSize,
    },
    multiline: { minHeight: 120, textAlignVertical: 'top' },
  });
