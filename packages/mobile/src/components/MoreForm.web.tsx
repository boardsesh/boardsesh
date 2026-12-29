import { useTypographyStyles, type TypographyScale } from '../hooks/use-typography-styles';
// MoreForm — web implementation (react-native-web + react-native-paper). The main
// "More" settings screen, rendered from the same plain `MoreFormModel` the native
// files consume. Structurally follows MoreForm.android.tsx: each section is an
// optional title, a Material card (`Surface`) wrapping its rows — or standalone
// buttons for an all-button section — then an optional footer.
//
// This is a Phase-0 minimal-functional port: it renders every row kind and its
// handlers fire, composed from Paper primitives + the reused web controls
// (`Button`, `SegmentedControl`). Row-level polish (leading-icon tint parity, the
// exact card insets) is a Phase-1 item. The row-kind exhaustiveness guard and the
// select-label lookup live in MoreForm.logic.ts, shared with both native files.

import { useId, useState, type ReactNode } from 'react';
import { Text as RNText, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Divider, List, Menu, Surface, Switch, Text } from 'react-native-paper';
import { useTheme } from '../providers/theme-provider';
import { spacing } from '../theme/tokens';
import { Button } from './Button';
import { SegmentedControl } from './SegmentedControl';
import { MarkerMultiplierSlider } from './settings/MarkerMultiplierSlider';
import {
  assertNeverRow,
  buttonRowVariant,
  disabledOptionKeys,
  guardedButtonPress,
  selectedOptionLabel,
  toggleRowSubtitle,
  useOpensOutsideAppHint,
} from './MoreForm.logic';
import type { MoreFormProps, MoreIconName, MoreRow, MoreSelectRow, MoreToggleRow } from './MoreForm.types';

// Semantic leading-icon name → MaterialCommunityIcons glyph (Paper routes `icon`
// through the app's MDI font). Minimal-functional: each glyph reads sensibly for
// its row; exact parity with the bundled Android vector set is a Phase-1 item.
const MORE_ICON: Record<MoreIconName, string> = {
  integrations: 'link-variant',
  boardLook: 'tune',
  accessibility: 'human',
  storage: 'database-outline',
  translate: 'translate',
  devServers: 'server',
  otaChannel: 'cloud-download-outline',
  featureFlags: 'flag-outline',
  branchSwitcher: 'source-branch',
  editProfile: 'account-edit-outline',
  privacy: 'lock-outline',
  account: 'account-circle-outline',
  general: 'cog-outline',
  climbs: 'format-list-bulleted',
  home: 'home-outline',
  discover: 'bookmark-outline',
  timers: 'timer-outline',
  videos: 'video-outline',
  activity: 'sync',
  earlyAccess: 'flask-outline',
  developer: 'wrench-outline',
  export: 'export-variant',
  policy: 'file-document-outline',
};

/**
 * A row's own name for assistive tech (`accessibilityLabel`) replaces the name
 * the browser builds from the row's text, and with it the line under the label
 * and the value. So the value rides the name, as the native renderers say it,
 * and the line under the label is the row's description (`aria-describedby`).
 * Without its own name, the row is named from its text as before.
 */
function useNamedRowText(accessibilityLabel: string | undefined, description: string | undefined) {
  const descriptionId = useId();
  if (!accessibilityLabel || !description) {
    return { description, describedBy: undefined };
  }
  return {
    // Nested inside Paper's description Text, so it keeps that line's style.
    description: <RNText nativeID={descriptionId}>{description}</RNText>,
    describedBy: descriptionId,
  };
}

function SelectRow({ row }: { row: MoreSelectRow }) {
  const styles = useTypographyStyles(createStyles);
  const [visible, setVisible] = useState(false);
  const { systemColors } = useTheme();
  const currentLabel = selectedOptionLabel(row.options, row.selectedKey);
  const named = useNamedRowText(row.accessibilityLabel, row.subtitle);
  return (
    <Menu
      visible={visible && !row.disabled}
      onDismiss={() => setVisible(false)}
      anchor={
        <List.Item
          title={row.label}
          description={named.description}
          accessibilityLabel={row.accessibilityLabel ? `${row.accessibilityLabel}, ${currentLabel}` : undefined}
          aria-describedby={named.describedBy}
          disabled={row.disabled}
          style={row.disabled ? styles.disabledRow : undefined}
          aria-disabled={row.disabled ?? false}
          onPress={() => {
            if (!row.disabled) {
              setVisible(true);
            }
          }}
          right={() => (
            <Text style={[styles.selectValue, { color: systemColors.secondaryLabel as string }]}>{currentLabel}</Text>
          )}
        />
      }
    >
      {row.options.map((option) => (
        <Menu.Item
          key={option.key}
          title={option.label}
          onPress={() => {
            setVisible(false);
            if (!row.disabled) {
              row.onSelect(option.key);
            }
          }}
        />
      ))}
    </Menu>
  );
}

function ToggleRow({ row }: { row: MoreToggleRow }) {
  const styles = useTypographyStyles(createStyles);
  // The reason replaces the description while greyed out (`toggleRowSubtitle`).
  const named = useNamedRowText(row.accessibilityLabel, toggleRowSubtitle(row).text);
  return (
    <List.Item
      title={row.label}
      description={named.description}
      accessibilityLabel={row.accessibilityLabel}
      aria-describedby={named.describedBy}
      disabled={row.disabled}
      style={row.disabled ? styles.disabledToggle : undefined}
      onPress={() => {
        if (!row.disabled) {
          row.onValueChange(!row.value);
        }
      }}
      accessibilityRole="switch"
      aria-checked={row.value}
      aria-disabled={row.disabled ?? false}
      right={() => <Switch value={row.value} disabled={row.disabled} pointerEvents="none" />}
    />
  );
}

function RenderRow({ row }: { row: MoreRow }): ReactNode {
  const styles = useTypographyStyles(createStyles);
  const { systemColors } = useTheme();
  const opensOutsideAppHint = useOpensOutsideAppHint();
  switch (row.kind) {
    case 'nav':
      return (
        <List.Item
          key={row.key}
          title={row.label}
          description={row.subtitle}
          onPress={row.onPress}
          accessibilityHint={row.external ? opensOutsideAppHint : undefined}
          left={row.icon ? (props) => <List.Icon {...props} icon={MORE_ICON[row.icon as MoreIconName]} /> : undefined}
          right={(props) => (
            <View style={styles.trailing}>
              {row.badge ? <Text style={styles.badge}>{row.badge}</Text> : null}
              {row.value ? (
                <Text style={[styles.trailingValue, { color: systemColors.secondaryLabel as string }]}>
                  {row.value}
                </Text>
              ) : null}
              {row.external ? <List.Icon {...props} icon="open-in-new" /> : null}
            </View>
          )}
        />
      );
    case 'value': {
      const valueBelow = row.valuePlacement === 'below';
      return (
        <List.Item
          key={row.key}
          title={row.label}
          // Below, the value leads the description, on its own line.
          description={valueBelow ? [row.value, row.subtitle].filter(Boolean).join('\n') : row.subtitle}
          // A value row's subtitle can be several facts (a stored board's size,
          // config and last sync), so don't clip it at Paper's default 2 lines.
          descriptionNumberOfLines={4}
          onPress={row.onPress}
          accessibilityHint={row.accessibilityHint}
          aria-busy={row.busy ?? false}
          right={() => (
            <View style={styles.trailing}>
              {row.busy ? <ActivityIndicator size="small" /> : null}
              {!valueBelow && row.value ? (
                <Text style={[styles.trailingValue, { color: systemColors.secondaryLabel as string }]}>
                  {row.value}
                </Text>
              ) : null}
            </View>
          )}
        />
      );
    }
    case 'toggle':
      return <ToggleRow key={row.key} row={row} />;
    case 'segmented':
      return (
        <View key={row.key} style={styles.segmentedRow}>
          <SegmentedControl
            options={row.options.map((option) => ({ key: option.key, label: option.label }))}
            selectedKey={row.selectedKey}
            onSelect={row.onSelect}
            disabledKeys={disabledOptionKeys(row.options, row.disabled, row.disabledKeys)}
            accessibilityLabel={row.label}
          />
        </View>
      );
    case 'select':
      return <SelectRow key={row.key} row={row} />;
    case 'info':
      return (
        <View key={row.key} style={styles.infoRow}>
          <Text style={styles.infoLabel}>{row.label}</Text>
          <Text style={styles.infoBody} selectable={row.selectable}>
            {row.body}
          </Text>
          {row.detail ? (
            <Text style={styles.infoDetail} selectable={row.selectable}>
              {row.detail}
            </Text>
          ) : null}
        </View>
      );
    case 'button':
      // `subtle` is always a text button, whatever the role: red for Delete
      // Account, the brand colour for a board-look Reset.
      return (
        <View key={row.key} style={styles.buttonRow}>
          <Button
            title={row.label}
            onPress={guardedButtonPress(row)}
            variant={buttonRowVariant(row)}
            role={row.role === 'destructive' ? 'destructive' : 'default'}
            disabled={row.disabled ?? false}
            loading={row.loading ?? false}
            style={styles.fullWidth}
          />
        </View>
      );
    case 'slider':
      return (
        <View key={row.key} style={styles.sliderRow}>
          <MarkerMultiplierSlider
            accessibilityLabel={row.label}
            value={row.value}
            min={row.min}
            max={row.max}
            step={row.step}
            format={row.format}
            onChange={row.onValueChange}
            onChangeEnd={row.onCommit}
          />
        </View>
      );
    case 'custom':
      // No native host on web — the subtree is already React Native Web, so it
      // renders inline. `height` still applies so the row matches the native
      // platforms and a fixed-height carousel doesn't collapse.
      return (
        <View key={row.key} style={[{ height: row.height }, row.fullBleed ? undefined : styles.customRow]}>
          {row.content}
        </View>
      );
    default:
      return assertNeverRow(row);
  }
}

export function MoreForm({ model }: MoreFormProps) {
  const styles = useTypographyStyles(createStyles);
  const { systemColors } = useTheme();

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
      {model.sections.map((section) => {
        const allButtons = section.rows.every((row) => row.kind === 'button');
        const fullBleed = section.rows.some((row) => row.kind === 'custom' && row.fullBleed);
        const renderSectionRows = () => {
          if (fullBleed) {
            return (
              <View style={styles.fullBleed}>
                {section.rows.map((row) => (
                  <RenderRow key={row.key} row={row} />
                ))}
              </View>
            );
          }
          if (allButtons) {
            return section.rows.map((row) => <RenderRow key={row.key} row={row} />);
          }
          return (
            <Surface style={styles.card} elevation={1}>
              {section.rows.map((row, index) => (
                <View key={row.key}>
                  {index > 0 ? <Divider /> : null}
                  {<RenderRow key={row.key} row={row} />}
                </View>
              ))}
            </Surface>
          );
        };
        return (
          <View key={section.key} style={styles.section}>
            {section.title ? (
              <Text style={[styles.sectionTitle, { color: systemColors.secondaryLabel as string }]}>
                {section.title}
              </Text>
            ) : null}
            {renderSectionRows()}
            {section.footer ? (
              <Text style={[styles.sectionFooter, { color: systemColors.secondaryLabel as string }]}>
                {section.footer}
              </Text>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    disabledToggle: { opacity: 0.4 },
    disabledRow: { opacity: 0.4 },
    scroll: {
      flex: 1,
    },
    content: {
      padding: spacing[4],
      paddingBottom: spacing[10],
      gap: spacing[3],
    },
    section: {
      gap: spacing[2],
    },
    sectionTitle: {
      fontSize: textStyles.footnote.fontSize,
      fontWeight: '600',
      opacity: 0.7,
    },
    sectionFooter: {
      fontSize: textStyles.caption1.fontSize,
      opacity: 0.6,
    },
    card: {
      borderRadius: 12,
      overflow: 'hidden',
    },
    fullBleed: {
      marginHorizontal: -spacing[4],
    },
    trailing: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing[2],
    },
    badge: {
      fontSize: textStyles.caption1.fontSize,
      fontWeight: '600',
    },
    trailingValue: {
      alignSelf: 'center',
      fontSize: textStyles.subheadline.fontSize,
    },
    selectValue: {
      alignSelf: 'center',
      fontSize: textStyles.subheadline.fontSize,
    },
    segmentedRow: {
      paddingHorizontal: spacing[4],
      paddingVertical: spacing[3],
    },
    sliderRow: {
      paddingHorizontal: spacing[4],
      paddingVertical: spacing[2],
    },
    customRow: {
      paddingHorizontal: spacing[4],
    },
    infoRow: {
      paddingHorizontal: spacing[4],
      paddingVertical: spacing[3],
      gap: spacing[1],
    },
    infoLabel: {
      fontSize: textStyles.caption1.fontSize,
      opacity: 0.6,
    },
    infoBody: {
      fontSize: textStyles.subheadline.fontSize,
    },
    infoDetail: {
      fontSize: textStyles.caption2.fontSize,
      opacity: 0.6,
    },
    buttonRow: {
      paddingVertical: spacing[1],
    },
    fullWidth: {
      alignSelf: 'stretch',
    },
  });
