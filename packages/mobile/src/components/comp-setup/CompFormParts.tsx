import { memo, type ComponentProps, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { AccessibleTextInput as TextInput } from '../AccessibleTextInput';
import { AppMenu } from '../AppMenu';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import type { AppMenuAction } from '../AppMenu.types';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { Text } from '../Text';

// The pieces every comp setup form is built from: a keyboard-aware scroll, a
// labelled text field with an optional counter, and a row whose value opens a
// native menu. Saves sit in the header (useHeaderActions), never in the body.

/** The scrolling body of a setup form, lifted over the keyboard on iOS. */
export function CompFormScroll({ children, testID }: { children: ReactNode; testID?: string }) {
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
export function CompFootnote({ children, tone = 'secondary' }: { children: string; tone?: 'secondary' | 'error' }) {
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

type CompTextFieldProps = Omit<ComponentProps<typeof TextInput>, 'style'> & {
  label: string;
  /** "12/16" at the trailing edge of the label, red once over. */
  counter?: { used: number; max: number; over: boolean };
  hint?: string;
  error?: string | null;
  multiline?: boolean;
  /** For what is copied letter by letter, such as a password. */
  monospaced?: boolean;
  /** A 44pt button at the trailing edge, inside the field. */
  accessory?: ReactNode;
};

/** A labelled text field on the raised input surface. */
export function CompTextField({
  label,
  counter,
  hint,
  error,
  multiline,
  monospaced = false,
  accessory,
  ...inputProps
}: CompTextFieldProps) {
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
      <View>
        <TextInput
          placeholderTextColor={systemColors.tertiaryLabel}
          accessibilityLabel={label}
          multiline={multiline}
          {...inputProps}
          style={[
            fieldStyles.input,
            multiline ? fieldStyles.multiline : null,
            monospaced ? styles.monospaced : null,
            accessory ? styles.besideAccessory : null,
            {
              color: systemColors.label,
              borderColor: error ? systemColors.error : systemColors.separator,
              backgroundColor: systemColors.secondaryBackground,
            },
          ]}
        />
        {accessory ? <View style={styles.accessory}>{accessory}</View> : null}
      </View>
      {error ? <CompFootnote tone="error">{error}</CompFootnote> : null}
      {!error && hint ? <CompFootnote>{hint}</CompFootnote> : null}
    </View>
  );
}

type CompMenuRowProps = {
  label: string;
  value: string;
  actions: AppMenuAction[];
  onSelectIndex: (index: number) => void;
  testID?: string;
};

/** One grouped row: the label, and a native menu whose anchor reads the value. */
export const CompMenuRow = memo(function CompMenuRow({
  label,
  value,
  actions,
  onSelectIndex,
  testID,
}: CompMenuRowProps) {
  return (
    <View style={[insetGroupedRowStyles.row, styles.menuRow]} testID={testID}>
      <Text
        variant="body"
        style={styles.menuLabel}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {label}
      </Text>
      <AppMenu
        label={value}
        accessibilityLabel={`${label}, ${value}`}
        actions={actions}
        onSelectIndex={onSelectIndex}
      />
    </View>
  );
});

type CompValueRowProps = {
  label: string;
  value?: string;
  /** With it, the row opens something: a chevron and a button role. */
  onPress?: () => void;
  testID?: string;
};

/** One grouped row: a label, a value in secondary label, and a chevron when it opens something. */
export const CompValueRow = memo(function CompValueRow({ label, value, onPress, testID }: CompValueRowProps) {
  const { systemColors } = useTheme();
  const content = (
    <>
      <Text variant="body" style={styles.menuLabel}>
        {label}
      </Text>
      {value ? (
        <Text variant="body" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.value}>
          {value}
        </Text>
      ) : null}
      {onPress ? <NavigationChevron /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View style={[insetGroupedRowStyles.row, styles.valueRow]} accessible testID={testID}>
        {content}
      </View>
    );
  }
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      rippleColor={systemColors.label as string}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      style={[insetGroupedRowStyles.row, styles.valueRow]}
      testID={testID}
    >
      {content}
    </PressableSurface>
  );
});

/** A grouped card of rows with its footnote, the shape of a Settings section. */
export function CompGroup({ children, footnote }: { children: ReactNode; footnote?: string }) {
  return (
    <View style={styles.group}>
      <InsetGroupedList separatorInset="gutter">{children}</InsetGroupedList>
      {footnote ? <CompFootnote>{footnote}</CompFootnote> : null}
    </View>
  );
}

/** A plain label above a group. */
export function CompGroupLabel({ children }: { children: string }) {
  const { systemColors } = useTheme();
  return (
    <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.groupLabel} accessibilityRole="header">
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing[4], gap: spacing[4] },
  field: { gap: spacing[1] },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  label: { textTransform: 'uppercase', flexShrink: 1 },
  monospaced: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  besideAccessory: { paddingEnd: spacing[12] },
  accessory: { position: 'absolute', end: 0, top: 0, bottom: 0, justifyContent: 'center' },
  footnote: { marginTop: spacing[1] },
  menuRow: { flexWrap: 'wrap', justifyContent: 'space-between' },
  menuLabel: { flexShrink: 1 },
  valueRow: { justifyContent: 'space-between' },
  value: { flexShrink: 1, textAlign: 'right' },
  group: { gap: spacing[1] },
  groupLabel: { textTransform: 'uppercase', marginBottom: -spacing[2] },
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
