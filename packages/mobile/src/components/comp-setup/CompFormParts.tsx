import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { FormFootnote } from '../forms/FormParts';
import { AppMenu } from '../AppMenu';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import type { AppMenuAction } from '../AppMenu.types';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { Text } from '../Text';

export { FormFootnote as CompFootnote };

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
      {footnote ? <FormFootnote>{footnote}</FormFootnote> : null}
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
  menuRow: { flexWrap: 'wrap', justifyContent: 'space-between' },
  menuLabel: { flexShrink: 1 },
  valueRow: { justifyContent: 'space-between' },
  value: { flexShrink: 1, textAlign: 'right' },
  group: { gap: spacing[1] },
  groupLabel: { textTransform: 'uppercase', marginBottom: -spacing[2] },
});
