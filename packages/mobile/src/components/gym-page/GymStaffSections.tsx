// The gym page's link rows, and the groups made only of them: "Start here" for
// staff who have just started running the gym, then "Get climbers here" and
// "Run your gym".

import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import type { IconName } from '../icon-map';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { ShelfSection } from '../ShelfHeader';
import { Text } from '../Text';
import type { GymRunTool, GymShareTool, GymStaffTool, GymStartRow } from './gym-page-view-model';
import type { GymPageActions } from './GymPageSections';

/**
 * What trails a row: a chevron for a screen in the app, ↗ when it leaves the
 * app for the website (with the hint saying so), nothing for an action that
 * opens a system sheet (Share).
 */
export type GymLinkRowAccessory = 'chevron' | 'external' | 'none';

/** One row of a small inset group: a glyph, a label and its accessory. */
export const GymLinkRow = memo(function GymLinkRow({
  icon,
  label,
  accessory = 'chevron',
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  accessory?: GymLinkRowAccessory;
  onPress: () => void;
  testID?: string;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const external = accessory === 'external';
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      rippleColor={systemColors.label as string}
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={label}
      accessibilityHint={external ? t('mobile.gymPage.opensWebsite') : undefined}
      style={insetGroupedRowStyles.row}
      testID={testID}
    >
      <View style={insetGroupedRowStyles.leading}>
        <Icon name={icon} size={20} color={systemColors.secondaryLabel} />
      </View>
      <Text variant="body" color={systemColors.label} style={insetGroupedRowStyles.text}>
        {label}
      </Text>
      {external ? <Icon name="open.external" size={15} color={systemColors.tertiaryLabel} /> : null}
      {accessory === 'chevron' ? <NavigationChevron /> : null}
    </PressableSurface>
  );
});

const START_ICONS: Record<GymStartRow, IconName> = {
  boards: 'boards',
  hours: 'clock',
  picks: 'playlist',
  poster: 'print',
  tv: 'tv',
};
const START_ACCESSORIES: Record<GymStartRow, GymLinkRowAccessory> = {
  boards: 'chevron',
  hours: 'chevron',
  picks: 'chevron',
  poster: 'external',
  tv: 'external',
};
const TOOL_ICONS: Record<GymStaffTool, IconName> = {
  share: 'share',
  poster: 'print',
  picks: 'playlist',
  editDetails: 'edit',
  nearbyBoards: 'location',
  kiosks: 'tv',
  insights: 'chart.bar',
  guide: 'help',
};
const TOOL_ACCESSORIES: Record<GymStaffTool, GymLinkRowAccessory> = {
  share: 'none',
  poster: 'external',
  picks: 'chevron',
  editDetails: 'chevron',
  nearbyBoards: 'external',
  kiosks: 'external',
  insights: 'chevron',
  guide: 'external',
};

function useStartLabel(row: GymStartRow): string {
  const { t } = useTranslation('boards');
  switch (row) {
    case 'boards':
      return t('mobile.gymPage.startBoards');
    case 'hours':
      return t('mobile.gymPage.startHours');
    case 'picks':
      return t('mobile.gymPage.startPicks');
    // The same page as the poster row in "Get climbers here", so the same words.
    case 'poster':
      return t('mobile.gymPage.printPoster');
    case 'tv':
      return t('mobile.gymPage.startTv');
  }
}

function useToolLabel(tool: GymStaffTool): string {
  const { t } = useTranslation('boards');
  switch (tool) {
    case 'share':
      return t('mobile.gymPage.shareGym');
    case 'poster':
      return t('mobile.gymPage.printPoster');
    case 'picks':
      return t('mobile.gymPage.newHereLists');
    case 'editDetails':
      return t('mobile.gymPage.editDetails');
    case 'nearbyBoards':
      return t('mobile.gymPage.nearbyBoards');
    case 'kiosks':
      return t('mobile.gymPage.kiosks');
    case 'insights':
      return t('gymReporting.title');
    case 'guide':
      return t('mobile.gymPage.climbersGuide');
  }
}

const StartRow = memo(function StartRow({ row, onPress }: { row: GymStartRow; onPress: (row: GymStartRow) => void }) {
  const label = useStartLabel(row);
  const handlePress = useCallback(() => onPress(row), [onPress, row]);
  return (
    <GymLinkRow
      icon={START_ICONS[row]}
      label={label}
      accessory={START_ACCESSORIES[row]}
      onPress={handlePress}
      testID={`gym-page-start-${row}`}
    />
  );
});

const ToolRow = memo(function ToolRow({
  tool,
  onPress,
}: {
  tool: GymStaffTool;
  onPress: (tool: GymStaffTool) => void;
}) {
  const label = useToolLabel(tool);
  const handlePress = useCallback(() => onPress(tool), [onPress, tool]);
  return (
    <GymLinkRow
      icon={TOOL_ICONS[tool]}
      label={label}
      accessory={TOOL_ACCESSORIES[tool]}
      onPress={handlePress}
      testID={`gym-page-tool-${tool}`}
    />
  );
});

/** "Start here": the steps left for staff who have just started running the gym (`startHereFor`). */
export const GymStartHereSection = memo(function GymStartHereSection({
  rows,
  actions,
}: {
  rows: readonly GymStartRow[];
  actions: GymPageActions;
}) {
  const { t } = useTranslation('boards');
  return (
    <ShelfSection title={t('mobile.gymPage.startTitle')} testID="gym-page-start">
      <View style={styles.gutter}>
        <InsetGroupedList>
          {rows.map((row) => (
            <StartRow key={row} row={row} onPress={actions.onStartRow} />
          ))}
        </InsetGroupedList>
      </View>
    </ShelfSection>
  );
});

function ToolGroup({
  title,
  testID,
  tools,
  onPress,
}: {
  title: string;
  testID: string;
  tools: readonly GymStaffTool[];
  onPress: (tool: GymStaffTool) => void;
}) {
  return (
    <ShelfSection title={title} testID={testID}>
      <View style={styles.gutter}>
        <InsetGroupedList>
          {tools.map((tool) => (
            <ToolRow key={tool} tool={tool} onPress={onPress} />
          ))}
        </InsetGroupedList>
      </View>
    </ShelfSection>
  );
}

/**
 * The staff's two groups, in one list cell: "Get climbers here" (share the
 * page, its QR poster, the "New here?" lists, the docs guide), then "Run your
 * gym" (details and analytics in the app, boards and TVs on the website).
 */
export const GymStaffToolsSection = memo(function GymStaffToolsSection({
  shareTools,
  tools,
  actions,
}: {
  shareTools: readonly GymShareTool[];
  tools: readonly GymRunTool[];
  actions: GymPageActions;
}) {
  const { t } = useTranslation('boards');
  return (
    <>
      {shareTools.length > 0 ? (
        <ToolGroup
          title={t('mobile.gymPage.shareTitle')}
          testID="gym-page-share"
          tools={shareTools}
          onPress={actions.onStaffTool}
        />
      ) : null}
      {tools.length > 0 ? (
        <ToolGroup
          title={t('mobile.gymPage.staffTitle')}
          testID="gym-page-staff"
          tools={tools}
          onPress={actions.onStaffTool}
        />
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  gutter: {
    paddingHorizontal: spacing[4],
  },
});
