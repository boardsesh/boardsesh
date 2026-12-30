// MoreForm — Android implementation, a Jetpack Compose `LazyColumn` via
// @expo/ui/jetpack-compose.
//
// The entire "More" settings screen is ONE `Host` containing a single
// `LazyColumn` — the Compose counterpart to the iOS `Form`. Like the
// FeatureFlagsForm pilot, the whole list lives under one `Host`. A `LazyColumn`
// virtualizes its items, so the Host is `style={{ flex: 1 }}` (NOT `matchContents`,
// which per-row controls use to report intrinsic height back to RN).
//
// Each section becomes: an optional title `Text`, then either a Material `Card`
// wrapping its rows (nav / toggle / segmented / select / info / value) OR
// standalone `Button`s (an all-button section like the account actions), then an
// optional footer `Text`. Brand colours come from the `expo-ui-modifiers` bridge; M3
// surface/label colours come from the Compose Material theme the Host sets up.
//
// The screen (more.tsx) precomputes every string + handler (incl. haptics); this
// tree renders props and invokes handlers.

import { useEffect, useState, type ReactNode } from 'react';
import {
  Column,
  Row,
  Text,
  Switch,
  Button,
  OutlinedButton,
  TextButton,
  Badge,
  Icon,
  IconButton,
  Spacer,
  SingleChoiceSegmentedButtonRow,
  SegmentedButton,
  DropdownMenu,
  DropdownMenuItem,
  BasicTextField,
  Slider,
  CircularProgressIndicator,
  useNativeState,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding, alpha, weight, clickable, size, semantics } from '@expo/ui/jetpack-compose/modifiers';
import { type ColorValue } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import {
  errorLabelOnContainer,
  segmentedBrandColors,
  sliderControlColors,
  switchControlColors,
  type BrandControlColors,
} from '../theme/expo-ui-modifiers';
import { material, spacing } from '../theme/tokens';
import { materialTextStyles } from '../theme/typography';
import {
  assertNeverRow,
  buttonRowVariant,
  guardedButtonPress,
  isButtonRowPressable,
  selectedOptionLabel,
  useOpensOutsideAppHint,
} from './MoreForm.logic';
import { materialStepCount, useSliderCommit } from './MoreForm.slider';
import type { MoreButtonRow, MoreNavRow, MoreRow, MoreSelectRow, MoreSliderRow, MoreValueRow } from './MoreForm.types';
import { MORE_ICON_SOURCE, OPEN_EXTERNAL_ICON_SOURCE, ROW_ACTION_ICON_SOURCE } from './settings-row-icons.android';

// Trailing disclosure chevron. The Compose `Icon` needs a vector-drawable source,
// so a muted `›` glyph stands in for the disclosure indicator on these nav rows.
const CHEVRON = '›';
// M3's disabled-content opacity, for a select row that cannot open.
const DISABLED_ROW = alpha(material.disabledContentOpacity);
const ROW_PADDING = padding(spacing[4], spacing[3], spacing[4], spacing[3]);
// Vertical gap between sections, so each section's card reads as its own group.

export type RowColors = {
  brandColors: BrandControlColors;
  /** A destructive button's label, readable on the page and on a row's card. */
  destructiveLabel: string;
  /** On-track in the control tint (dark thumb in dark mode); Velvet off state. */
  switchColors: ReturnType<typeof switchControlColors>;
  segmentColors: ReturnType<typeof segmentedBrandColors>;
  /** Tint for a nav row's leading Material icon — the secondary-label colour. */
  iconTint: ColorValue;
  /**
   * Scheme-aware label colour for the select-row DropdownMenu popup. The popup is
   * a separate Compose composition the Host's `colorScheme` doesn't reach, and a
   * custom `Text` in an item slot doesn't inherit `DropdownMenuItem`'s content
   * colour — so without this the option labels render dark-on-dark when the app
   * runs dark on a light-mode device (same fix as AppMenu.android).
   */
  itemColor: string;
  /**
   * Section title/footer colour. These `Text` nodes sit directly in the
   * `LazyColumn`, not inside a `Card` — so unlike row text they get no M3
   * on-surface content colour from a surrounding container and render black
   * regardless of `colorScheme` unless given one explicitly (same class of bug
   * as `itemColor` above).
   */
  sectionTextColor: string;
};

function SelectRow({ row, colors }: { row: MoreSelectRow; colors: RowColors }) {
  const [expanded, setExpanded] = useState(false);
  const currentLabel = selectedOptionLabel(row.options, row.selectedKey);
  // A disabled row drops its click target (the menu can't open) and dims to
  // M3's disabled-content opacity.
  const triggerModifiers = row.disabled
    ? [fillMaxWidth(), ROW_PADDING, DISABLED_ROW]
    : [fillMaxWidth(), clickable(() => setExpanded(true)), ROW_PADDING];
  return (
    <DropdownMenu expanded={expanded && !row.disabled} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>
        <Row modifiers={triggerModifiers} verticalAlignment="center">
          <Column modifiers={[weight(1)]}>
            <Text style={{ typography: 'bodyLarge' }}>{row.label}</Text>
          </Column>
          <Text style={{ typography: 'bodyMedium' }} modifiers={[alpha(0.6)]}>
            {currentLabel}
          </Text>
          <Text style={{ typography: 'titleMedium' }} modifiers={[alpha(0.4)]}>
            {CHEVRON}
          </Text>
        </Row>
      </DropdownMenu.Trigger>
      <DropdownMenu.Items>
        {row.options.map((option) => (
          <DropdownMenuItem
            key={option.key}
            // Both the item's own content colour and the custom `Text` in its
            // slot need setting — see the `RowColors.itemColor` doc comment.
            elementColors={{ textColor: colors.itemColor }}
            onClick={() => {
              if (!row.disabled) {
                row.onSelect(option.key);
              }
              setExpanded(false);
            }}
          >
            <DropdownMenuItem.Text>
              <Text color={colors.itemColor}>{option.label}</Text>
            </DropdownMenuItem.Text>
          </DropdownMenuItem>
        ))}
      </DropdownMenu.Items>
    </DropdownMenu>
  );
}

function SelectableInfoText({ text, detail = false }: { text: string; detail?: boolean }) {
  const textState = useNativeState(text);

  useEffect(() => {
    textState.set(text);
  }, [text, textState]);

  return (
    <BasicTextField
      value={textState}
      readOnly
      textStyle={detail ? materialTextStyles.caption1 : materialTextStyles.subheadline}
      modifiers={[fillMaxWidth(), ...(detail ? [alpha(0.6)] : [])]}
    />
  );
}

function NavRow({ row, colors }: { row: MoreNavRow; colors: RowColors }) {
  const opensOutsideAppHint = useOpensOutsideAppHint();
  const valueBelow = row.valuePlacement === 'below';
  return (
    <Row modifiers={[fillMaxWidth(), clickable(row.onPress), ROW_PADDING]} verticalAlignment="center">
      {/* Leading Material icon (a bundled XML vector drawable), tinted to the
          secondary-label colour with a trailing gap before the label column —
          the normal Material list-row layout. Omitted when the row has no icon. */}
      {row.icon ? (
        // Sized by modifier after the padding (as in Button.android.tsx): the
        // `size` prop lands first, so the gap would come out of the glyph's 22dp.
        <Icon
          source={MORE_ICON_SOURCE[row.icon]}
          tint={colors.iconTint}
          contentDescription={undefined}
          modifiers={[padding(0, 0, spacing[3], 0), size(22, 22)]}
        />
      ) : null}
      {/* The value trails, as on iOS and in the select rows. Under the label it
          made its row 72dp beside 48dp neighbours. */}
      <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: spacing[1] }}>
        <Text style={{ typography: 'bodyLarge' }}>{row.label}</Text>
        {valueBelow && row.value ? (
          <Text style={{ typography: 'bodyMedium' }} modifiers={[alpha(0.6)]}>
            {row.value}
          </Text>
        ) : null}
        {row.subtitle ? (
          <Text style={{ typography: 'bodySmall' }} modifiers={[alpha(0.6)]}>
            {row.subtitle}
          </Text>
        ) : null}
      </Column>
      {row.badge ? (
        <Badge containerColor={colors.brandColors.primaryFill} contentColor={colors.brandColors.onPrimary}>
          <Text style={{ typography: 'labelSmall' }}>{row.badge}</Text>
        </Badge>
      ) : null}
      {!valueBelow && row.value ? (
        <Text style={{ typography: 'bodyMedium' }} modifiers={[padding(spacing[2], 0, 0, 0), alpha(0.6)]}>
          {row.value}
        </Text>
      ) : null}
      <Spacer modifiers={[padding(spacing[2], 0, 0, 0)]} />
      {row.external ? (
        // The clickable Row merges its children's semantics, so TalkBack reads
        // this description after the label: the row's only hint mechanism here.
        <Icon
          source={OPEN_EXTERNAL_ICON_SOURCE}
          size={18}
          tint={colors.iconTint}
          contentDescription={opensOutsideAppHint}
        />
      ) : (
        <Text style={{ typography: 'titleMedium' }} modifiers={[alpha(0.4)]}>
          {CHEVRON}
        </Text>
      )}
    </Row>
  );
}

/**
 * A label with a trailing value or spinner: SwitcherForm's info row, with its
 * status row's `busy` spinner. Clickable (ripple, no chevron) only when the row
 * has an action. With `valuePlacement: 'below'` the value goes under the label.
 */
function ValueRow({ row }: { row: MoreValueRow }) {
  const valueBelow = row.valuePlacement === 'below';
  return (
    <Row
      modifiers={[fillMaxWidth(), ...(row.onPress ? [clickable(row.onPress)] : []), ROW_PADDING]}
      verticalAlignment="center"
    >
      <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: spacing[1] }}>
        <Text style={{ typography: 'bodyLarge' }}>{row.label}</Text>
        {valueBelow && row.value ? (
          <Text style={{ typography: 'bodyMedium' }} modifiers={[alpha(0.6)]}>
            {row.value}
          </Text>
        ) : null}
        {row.subtitle ? (
          <Text style={{ typography: 'bodySmall' }} modifiers={[alpha(0.6)]}>
            {row.subtitle}
          </Text>
        ) : null}
      </Column>
      {row.busy ? (
        // Padding before size, not after — see Button.android.tsx for why the
        // reverse order draws the indicator shrunk and off-centre.
        <CircularProgressIndicator modifiers={[padding(spacing[2], 0, 0, 0), size(20, 20)]} strokeWidth={2} />
      ) : null}
      {!valueBelow && row.value ? (
        <Text style={{ typography: 'bodyMedium' }} modifiers={[padding(spacing[2], 0, 0, 0), alpha(0.6)]}>
          {row.value}
        </Text>
      ) : null}
      {row.onPress && row.accessibilityHint ? (
        // The same mechanism as a nav row's open-external hint: the clickable Row
        // merges its children's semantics, so TalkBack reads this description
        // after the label. Nothing is drawn.
        <Spacer modifiers={[semantics({ contentDescription: row.accessibilityHint })]} />
      ) : null}
    </Row>
  );
}

/** A button's label, with a leading spinner while its action is in flight. */
function ButtonLabel({ row, spinnerColor }: { row: MoreButtonRow; spinnerColor: string }) {
  if (!row.loading) {
    return <Text>{row.label}</Text>;
  }
  return (
    <Row verticalAlignment="center">
      <CircularProgressIndicator
        color={spinnerColor}
        strokeWidth={2}
        modifiers={[padding(0, 0, spacing[2], 0), size(18, 18)]}
      />
      <Text>{row.label}</Text>
    </Row>
  );
}

/**
 * A `subtle` button is always a TEXT button — red for a destructive action
 * (Delete Account), the brand colour otherwise (a board-look Reset) — so a
 * secondary action never reads as a heavy filled block. A `primary` button is
 * filled, or outlined with a red label when destructive (Sign out). `disabled`
 * and `loading` both switch the native button off.
 */
function ButtonRow({ row, colors }: { row: MoreButtonRow; colors: RowColors }) {
  const isDestructive = row.role === 'destructive';
  const enabled = isButtonRowPressable(row);
  const handlePress = guardedButtonPress(row);
  const variant = buttonRowVariant(row);
  if (variant !== 'filled') {
    const contentColor = isDestructive ? colors.destructiveLabel : colors.brandColors.primary;
    const UnfilledButton = variant === 'text' ? TextButton : OutlinedButton;
    return (
      <UnfilledButton onClick={handlePress} enabled={enabled} modifiers={[fillMaxWidth()]} colors={{ contentColor }}>
        <ButtonLabel row={row} spinnerColor={contentColor} />
      </UnfilledButton>
    );
  }
  return (
    <Button onClick={handlePress} enabled={enabled} modifiers={[fillMaxWidth()]}>
      <ButtonLabel row={row} spinnerColor={colors.brandColors.onPrimary} />
    </Button>
  );
}

export function renderSettingsRow(row: MoreRow, colors: RowColors): ReactNode {
  switch (row.kind) {
    case 'nav':
      return <NavRow key={row.key} row={row} colors={colors} />;
    case 'toggle':
      return (
        <Row key={row.key} modifiers={[fillMaxWidth(), ROW_PADDING]} verticalAlignment="center">
          {/* Leading move buttons, as in Customize Home's sheet. Each is its own
              TalkBack stop with a full label ("Move Playlists up"); this Compose
              bridge has no custom accessibility actions. The icon takes the
              button's content colour, so a disabled one dims with it. */}
          {row.actions?.map((action) => (
            <IconButton
              key={action.key}
              onClick={() => {
                if (!action.disabled) {
                  action.onPress();
                }
              }}
              enabled={!action.disabled}
              colors={{ contentColor: colors.brandColors.primary }}
            >
              <Icon
                source={ROW_ACTION_ICON_SOURCE[action.icon]}
                size={22}
                contentDescription={action.accessibilityLabel}
              />
            </IconButton>
          ))}
          <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: spacing[1] }}>
            <Text style={{ typography: 'bodyLarge' }}>{row.label}</Text>
            {row.subtitle ? (
              <Text style={{ typography: 'bodySmall' }} modifiers={[alpha(0.6)]}>
                {row.subtitle}
              </Text>
            ) : null}
          </Column>
          {row.switchHidden ? null : (
            <Switch
              value={row.value}
              enabled={!row.disabled}
              onCheckedChange={(next) => {
                if (!row.disabled) {
                  row.onValueChange(next);
                }
              }}
              colors={colors.switchColors}
            />
          )}
        </Row>
      );
    case 'segmented':
      return (
        <Column key={row.key} modifiers={[fillMaxWidth(), ROW_PADDING]}>
          <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth()]}>
            {row.options.map((option) => (
              <SegmentedButton
                key={option.key}
                selected={option.key === row.selectedKey}
                enabled={!row.disabled && !row.disabledKeys?.has(option.key)}
                onClick={() => {
                  if (!row.disabled) {
                    row.onSelect(option.key);
                  }
                }}
                colors={colors.segmentColors}
              >
                <SegmentedButton.Label>
                  <Text>{option.label}</Text>
                </SegmentedButton.Label>
              </SegmentedButton>
            ))}
          </SingleChoiceSegmentedButtonRow>
        </Column>
      );
    case 'select':
      return <SelectRow key={row.key} row={row} colors={colors} />;
    case 'info':
      const renderRowDetail = () => {
        if (row.detail) {
          if (row.selectable) {
            return <SelectableInfoText text={row.detail} detail />;
          }
          return (
            <Text
              style={{
                typography: 'labelSmall',
              }}
              modifiers={[alpha(0.6)]}
            >
              {row.detail}
            </Text>
          );
        }
        return null;
      };
      return (
        <Column key={row.key} modifiers={[fillMaxWidth(), ROW_PADDING]} verticalArrangement={{ spacedBy: spacing[1] }}>
          <Text style={{ typography: 'bodySmall' }} modifiers={[alpha(0.6)]}>
            {row.label}
          </Text>
          {row.selectable ? (
            <SelectableInfoText text={row.body} />
          ) : (
            <Text style={{ typography: 'bodyMedium' }}>{row.body}</Text>
          )}
          {renderRowDetail()}
        </Column>
      );
    case 'value':
      return <ValueRow key={row.key} row={row} />;
    case 'button':
      return <ButtonRow key={row.key} row={row} colors={colors} />;
    case 'slider':
      return <SliderRow key={row.key} row={row} colors={colors} />;
    case 'custom':
      // Screens with a custom row render MoreFormRN themselves on Android (a
      // Compose RNHostView row draws blank, #6500). Fail loudly in dev rather
      // than leave a blank gap.
      if (__DEV__) {
        throw new Error(`MoreForm.android cannot draw custom row "${row.key}"; render MoreFormRN on Android`);
      }
      return null;
    default:
      return assertNeverRow(row);
  }
}

/**
 * A slider row. Its own component because `useSliderCommit` is a hook, and the
 * value label sits in a Row above the track.
 *
 * `materialStepCount` converts our increment into Material3's count-of-values-
 * between-the-endpoints — the two platforms mean different things by "step".
 */
function SliderRow({ row, colors }: { row: MoreSliderRow; colors: RowColors }) {
  const { handleValueChange, handleFinished } = useSliderCommit(row);
  return (
    <Column key={row.key} modifiers={[fillMaxWidth(), ROW_PADDING]} verticalArrangement={{ spacedBy: spacing[1] }}>
      <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
        <Column modifiers={[weight(1)]}>
          <Text>{row.label}</Text>
        </Column>
        <Text modifiers={[alpha(0.6)]}>{row.format(row.value)}</Text>
      </Row>
      <Slider
        value={row.value}
        min={row.min}
        max={row.max}
        steps={materialStepCount(row.min, row.max, row.step)}
        onValueChange={handleValueChange}
        onValueChangeFinished={handleFinished}
        colors={sliderControlColors(colors.brandColors)}
        modifiers={[fillMaxWidth()]}
      />
    </Column>
  );
}

export function useSettingsRowColors(): RowColors {
  const { brandColors, systemColors, colorScheme, m3 } = useTheme();
  return {
    brandColors,
    destructiveLabel: errorLabelOnContainer(colorScheme, brandColors.error),
    switchColors: switchControlColors(brandColors, m3, colorScheme),
    segmentColors: segmentedBrandColors(brandColors),
    iconTint: systemColors.secondaryLabel,
    itemColor: systemColors.label as string,
    sectionTextColor: systemColors.secondaryLabel as string,
  };
}
