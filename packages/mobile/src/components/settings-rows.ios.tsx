// The row renderer behind the SwiftUI settings forms: MoreForm.ios (Settings)
// and ClimbFilterForm.ios (the iOS Filters sheet). Each row kind maps to the
// idiomatic SwiftUI control: nav → a Button row whose leading symbol +
// title/subtitle go through a SwiftUI `Label` (so titles line up whatever the
// glyph's width), an optional badge and value, and a trailing chevron (an outward
// arrow when it leaves the app); toggle → Toggle; segmented → segmented Picker;
// select → menu-style Picker; info → read-only copy; value → a label with a
// trailing value or spinner; button → Button (destructive colours it red);
// custom → React Native content in a fixed-height row.

import type { ComponentProps } from 'react';
import {
  Picker,
  Toggle,
  Text,
  Button,
  Image,
  HStack,
  VStack,
  Spacer,
  Slider,
  Label,
  ProgressView,
  RNHostView,
} from '@expo/ui/swift-ui';
import {
  pickerStyle,
  tint,
  tag,
  textSelection,
  badge as badgeModifier,
  accessibilityLabel as accessibilityLabelModifier,
  accessibilityValue as accessibilityValueModifier,
  accessibilityHint as accessibilityHintModifier,
  frame,
  listRowInsets,
  listRowSeparator,
  disabled as disabledModifier,
} from '@expo/ui/swift-ui/modifiers';
import { useWindowDimensions, View } from 'react-native';
import { spacing } from '../theme/tokens';
import {
  assertNeverRow,
  guardedButtonPress,
  isButtonRowPressable,
  toggleRowSubtitle,
  useOpensOutsideAppHint,
} from './MoreForm.logic';
import { makeSelectHandler } from './SegmentedControl.logic';
import { useSliderCommit } from './MoreForm.slider';
import { CHEVRON, FOOTNOTE, PRIMARY_LABEL, ROW_ICON, SECONDARY_LABEL, TERTIARY_LABEL } from './settings-row-styles.ios';
import type {
  MoreButtonRow,
  MoreIconName,
  MoreNavRow,
  MoreRow,
  MoreSliderRow,
  MoreToggleRow,
  MoreValueRow,
} from './MoreForm.types';

// Row label colours and glyph sizes live in settings-row-styles.ios: fixed
// label / secondaryLabel / tertiaryLabel, never the accent (see that file for why).
const SELECTABLE_TEXT = textSelection(true);

/**
 * The two brand colours a row can tint with. `control` (the theme's `primary`)
 * is a control's on-state drawn on the card: Toggle, menu Picker, Slider, a
 * plain button. `fill` (`primaryFill`) is only for a surface that carries white
 * text, here the selected segment.
 */
export type SettingsRowTints = { control: string; fill: string };

// Check settings glyph names against the SF Symbol union accepted by SwiftUI.
type SystemImageName = NonNullable<ComponentProps<typeof Image>['systemName']>;

// Semantic icon → SF Symbol, validated without a call-site cast.
const IOS_SF_SYMBOL: Record<MoreIconName, SystemImageName> = {
  // Matches the Home chrome's bell, so the two ways into notifications read as
  // the same destination.
  // A shield with a check — "the crew vets this", rather than a gavel's
  // courtroom framing. Android uses the Material gavel drawable, the closest
  // glyph that set actually ships.
  // The integrations page links outside accounts (Strava and friends), so a
  // chain link, not the heart it used to borrow from Health.
  integrations: 'link',
  // The watch row pairs a Garmin, so an analog watch face rather than the Apple
  // Watch silhouette.
  // Sliders — a tuning glyph for the render + accessibility knobs, not the
  // wheelchair accessibility symbol the row used to be (it isn't a system
  // accessibility setting).
  boardLook: 'slider.horizontal.3',
  accessibility: 'figure.roll',
  // What iOS Settings itself uses for on-device storage. SF Symbols 2 (iOS 14+).
  storage: 'internaldrive',
  translate: 'character.bubble',
  devServers: 'server.rack',
  otaChannel: 'arrow.triangle.2.circlepath',
  featureFlags: 'flag',
  branchSwitcher: 'arrow.triangle.branch',
  editProfile: 'person.crop.circle',
  privacy: 'hand.raised',
  account: 'person.crop.circle',
  general: 'gearshape',
  // SF Symbols 4, iOS 16.0+.
  climbs: 'figure.climbing',
  // The Home tab's own glyph.
  home: 'house',
  // The Discover tab's own glyph.
  discover: 'bookmark',
  timers: 'timer',
  videos: 'video',
  // Sparkles for features not everyone has yet.
  activity: 'arrow.triangle.2.circlepath',
  earlyAccess: 'sparkles',
  // `hammer` drew larger than the other glyphs in the column.
  developer: 'wrench.and.screwdriver',
  export: 'square.and.arrow.up',
  policy: 'doc.text',
};

/** From the first accessibility text size up, a value beside its label breaks both in the middle of a word. */
const VALUE_BELOW_FONT_SCALE = 1.5;
const useIsValueBelow = () => useWindowDimensions().fontScale >= VALUE_BELOW_FONT_SCALE;

function NavRow({ row }: { row: MoreNavRow }) {
  const opensOutsideAppHint = useOpensOutsideAppHint();
  const isValueBelow = useIsValueBelow();
  const value = row.value ? <Text modifiers={[SECONDARY_LABEL]}>{row.value}</Text> : null;
  const modifiers = [
    ...(row.badge ? [badgeModifier(row.badge)] : []),
    ...(row.external ? [accessibilityHintModifier(opensOutsideAppHint)] : []),
  ];
  return (
    // A row Button. Every child sets an explicit foregroundStyle so the row reads
    // as a Settings row (label/secondary/tertiary), not the accent-tinted content
    // a Button gives its children by default. `badge(...)` adds the standard
    // trailing badge (the "New" pill); the manual chevron is the disclosure
    // indicator.
    //
    // The icon and title go through a SwiftUI `Label`: inside a Form, Label gives
    // every icon the same column width, so titles line up down the section even
    // though `gearshape` and `list.bullet.rectangle` are different widths. With no
    // icon the Label falls back to title-only.
    <Button onPress={row.onPress} modifiers={modifiers}>
      <HStack spacing={spacing[3]}>
        <Label
          icon={
            row.icon ? (
              <Image systemName={IOS_SF_SYMBOL[row.icon]} modifiers={[ROW_ICON, SECONDARY_LABEL]} />
            ) : undefined
          }
        >
          <VStack alignment="leading" spacing={spacing[1]}>
            <Text modifiers={[PRIMARY_LABEL]}>{row.label}</Text>
            {isValueBelow ? value : null}
            {row.subtitle ? <Text modifiers={[FOOTNOTE, SECONDARY_LABEL]}>{row.subtitle}</Text> : null}
          </VStack>
        </Label>
        <Spacer />
        {isValueBelow ? null : value}
        <Image systemName={row.external ? 'arrow.up.right' : 'chevron.forward'} modifiers={[CHEVRON, TERTIARY_LABEL]} />
      </HStack>
    </Button>
  );
}

/**
 * A label with a trailing value or spinner — the SwitcherForm info row plus its
 * status row's `busy` spinner. Tappable rows wrap it in a Button for the press
 * highlight; there is no chevron because the row does not navigate. With
 * `valuePlacement: 'below'` and at the largest text sizes the value goes under the label instead.
 */
function ValueRow({ row }: { row: MoreValueRow }) {
  const isLargeText = useIsValueBelow();
  const valueBelow = isLargeText || row.valuePlacement === 'below';
  const value = row.value ? <Text modifiers={[SECONDARY_LABEL]}>{row.value}</Text> : null;
  const body = (
    <HStack spacing={spacing[3]}>
      <VStack alignment="leading" spacing={spacing[1]}>
        <Text modifiers={[PRIMARY_LABEL]}>{row.label}</Text>
        {valueBelow ? value : null}
        {row.subtitle ? <Text modifiers={[FOOTNOTE, SECONDARY_LABEL]}>{row.subtitle}</Text> : null}
      </VStack>
      <Spacer />
      {row.busy ? <ProgressView /> : null}
      {valueBelow ? null : value}
    </HStack>
  );
  if (row.onPress) {
    return (
      <Button
        onPress={row.onPress}
        modifiers={row.accessibilityHint ? [accessibilityHintModifier(row.accessibilityHint)] : undefined}
      >
        {body}
      </Button>
    );
  }
  return body;
}

/**
 * A switch row. Two Text children → title + subtitle (SwiftUI styles the second
 * secondary and folds both into the VoiceOver label). Control tint on the track.
 *
 * With an `accessibilityLabel` the Toggle is named by it instead, and the
 * subtitle rides as its hint so VoiceOver still reads it. A disabled row's
 * reason (`disabledReason`) is its own line under the Toggle, at full label
 * contrast: `.disabled` dims everything inside the control.
 */
function ToggleRow({ row, controlTint }: { row: MoreToggleRow; controlTint: string }) {
  const subtitle = toggleRowSubtitle(row);
  const toggle = (
    <Toggle
      isOn={row.value}
      onIsOnChange={(next) => {
        if (!row.disabled) {
          row.onValueChange(next);
        }
      }}
      modifiers={[
        tint(controlTint),
        disabledModifier(row.disabled ?? false),
        ...(row.accessibilityLabel ? [accessibilityLabelModifier(row.accessibilityLabel)] : []),
        ...(row.accessibilityLabel && subtitle.text && !subtitle.isReason
          ? [accessibilityHintModifier(subtitle.text)]
          : []),
      ]}
    >
      <Text>{row.label}</Text>
      {subtitle.text && !subtitle.isReason ? <Text>{subtitle.text}</Text> : null}
    </Toggle>
  );
  if (!subtitle.isReason) {
    return toggle;
  }
  return (
    <VStack alignment="leading" spacing={spacing[1]}>
      {toggle}
      <Text modifiers={[FOOTNOTE, PRIMARY_LABEL]}>{subtitle.text}</Text>
    </VStack>
  );
}

/**
 * A standalone action. `destructive` colours the label red; any other button
 * takes the control tint explicitly, so it reads the same violet whether the
 * screen sits inside a tab (whose tint is the label colour) or on the root
 * stack (the app AccentColor). The action lives in the screen. A `subtle`
 * button keeps its colour but drops to footnote size so a secondary destructive
 * action (Delete Account) reads quieter than the primary one (Sign Out) stacked
 * above it, instead of two equal-weight red rows.
 *
 * `disabled` and `loading` both disable the native Button; `loading` also puts a
 * spinner beside the label so the climber can see the press landed.
 */
function ButtonRow({ row, controlTint }: { row: MoreButtonRow; controlTint: string }) {
  const role = row.role === 'destructive' ? 'destructive' : undefined;
  const modifiers = [
    ...(row.emphasis === 'subtle' ? [FOOTNOTE] : []),
    ...(role ? [] : [tint(controlTint)]),
    disabledModifier(!isButtonRowPressable(row)),
  ];
  const handlePress = guardedButtonPress(row);
  if (row.loading) {
    return (
      <Button role={role} onPress={handlePress} modifiers={modifiers}>
        <HStack spacing={spacing[2]}>
          <ProgressView />
          <Text>{row.label}</Text>
        </HStack>
      </Button>
    );
  }
  return <Button role={role} label={row.label} onPress={handlePress} modifiers={modifiers} />;
}

export function renderSettingsRow(row: MoreRow, tints: SettingsRowTints) {
  switch (row.kind) {
    case 'nav':
      return <NavRow key={row.key} row={row} />;
    case 'toggle':
      return <ToggleRow key={row.key} row={row} controlTint={tints.control} />;
    case 'segmented':
      // Native iOS segmented control; each option's `tag` maps selection to its
      // key. The section header is the visible label, so this only carries an
      // accessibility label for VoiceOver.
      return (
        <Picker
          key={row.key}
          selection={row.selectedKey}
          onSelectionChange={(value) => {
            if (typeof value !== 'string' || row.disabled) {
              return;
            }
            // A SwiftUI segmented Picker cannot grey out one segment, so a
            // disabled key is enforced by ignoring the tap — same degrade, and
            // the same helper, as SegmentedControl.ios.
            makeSelectHandler(row.onSelect, row.disabledKeys)(value);
          }}
          modifiers={[
            pickerStyle('segmented'),
            // The selected segment carries white text, so it takes the fill.
            tint(tints.fill),
            disabledModifier(row.disabled ?? false),
            ...(row.label ? [accessibilityLabelModifier(row.label)] : []),
          ]}
        >
          {row.options.map((option) => (
            <Text key={option.key} modifiers={[tag(option.key)]}>
              {option.label}
            </Text>
          ))}
        </Picker>
      );
    case 'select': {
      // Menu-style Picker: a labelled row showing the current value + chevron that
      // pops a menu on tap — the idiomatic iOS Settings language picker.
      const picker = (
        <Picker
          key={row.key}
          label={row.label}
          selection={row.selectedKey}
          onSelectionChange={(value) => {
            if (typeof value === 'string' && !row.disabled) {
              row.onSelect(value);
            }
          }}
          modifiers={[
            pickerStyle('menu'),
            tint(tints.control),
            disabledModifier(row.disabled ?? false),
            ...(row.accessibilityLabel ? [accessibilityLabelModifier(row.accessibilityLabel)] : []),
          ]}
        >
          {row.options.map((option) => (
            <Text key={option.key} modifiers={[tag(option.key)]}>
              {option.label}
            </Text>
          ))}
        </Picker>
      );
      if (!row.subtitle) {
        return picker;
      }
      // The explanation sits under the picker, in the same row, in the secondary style.
      return (
        <VStack key={row.key} alignment="leading" spacing={spacing[1]}>
          {picker}
          <Text modifiers={[FOOTNOTE, SECONDARY_LABEL]}>{row.subtitle}</Text>
        </VStack>
      );
    }
    case 'info':
      return (
        <VStack key={row.key} alignment="leading" spacing={spacing[1]}>
          <Text modifiers={[FOOTNOTE, SECONDARY_LABEL]}>{row.label}</Text>
          <Text modifiers={[PRIMARY_LABEL, ...(row.selectable ? [SELECTABLE_TEXT] : [])]}>{row.body}</Text>
          {row.detail ? (
            <Text modifiers={[FOOTNOTE, TERTIARY_LABEL, ...(row.selectable ? [SELECTABLE_TEXT] : [])]}>
              {row.detail}
            </Text>
          ) : null}
        </VStack>
      );
    case 'value':
      return <ValueRow key={row.key} row={row} />;
    case 'button':
      return <ButtonRow key={row.key} row={row} controlTint={tints.control} />;
    case 'slider':
      return <SliderRow key={row.key} row={row} controlTint={tints.control} />;
    case 'custom':
      // The one place React Native content lives inside the SwiftUI tree.
      // `frame` pins the height rather than letting `matchContents` negotiate
      // one, because that negotiation has under-reported inside a scrolling
      // container before (see sheet-detent-probe.ts).
      return (
        <VStack
          key={row.key}
          modifiers={[
            frame({ height: row.height }),
            ...(row.fullBleed
              ? [listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }), listRowSeparator('hidden')]
              : []),
          ]}
        >
          <RNHostView matchContents={false}>
            <View style={{ height: row.height }}>{row.content}</View>
          </RNHostView>
        </VStack>
      );
    default:
      return assertNeverRow(row);
  }
}

/**
 * A slider row. Its own component because `useSliderCommit` is a hook and the
 * row switch is a plain function — and because the value label has to sit in an
 * `HStack` above the track, which is two views, not one.
 */
function SliderRow({ row, controlTint }: { row: MoreSliderRow; controlTint: string }) {
  const { handleValueChange, handleEditingChanged } = useSliderCommit(row);
  return (
    <VStack alignment="leading" spacing={spacing[1]}>
      <HStack>
        <Text modifiers={[PRIMARY_LABEL]}>{row.label}</Text>
        <Spacer />
        <Text modifiers={[FOOTNOTE, SECONDARY_LABEL]}>{row.format(row.value)}</Text>
      </HStack>
      <Slider
        value={row.value}
        min={row.min}
        max={row.max}
        step={row.step}
        onValueChange={handleValueChange}
        onEditingChanged={handleEditingChanged}
        modifiers={[
          tint(controlTint),
          accessibilityLabelModifier(row.label),
          accessibilityValueModifier(row.format(row.value)),
        ]}
      />
    </VStack>
  );
}
