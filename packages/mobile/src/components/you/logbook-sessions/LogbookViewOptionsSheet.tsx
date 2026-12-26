// The Logbook's View options (verdict §2.5): what a session header, its summary
// and its climbs show. Show/hide only, saved on the phone (MMKV) as each
// switch flips; there is nothing to confirm, so the bar has only the close.

import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import {
  DEFAULT_LOGBOOK_VIEW_OPTIONS,
  LOGBOOK_VIEW_OPTION_KEYS,
  resetLogbookViewOptions,
  useLogbookViewOptions,
  type LogbookViewOptions,
} from '../../../lib/logbook-view-options';
import { spacing } from '../../../theme/tokens';
import { InsetGroupedActionRow } from '../../InsetGroupedActionRow';
import { InsetGroupedList } from '../../InsetGroupedList';
import { Sheet } from '../../Sheet';
import { SheetTopBar } from '../../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../../sheet-snap-points';
import { SwitchRow } from '../../SwitchRow';

type OptionCopy = { label: string; description: string };

export function LogbookViewOptionsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation('you');
  const [options, setOption] = useLogbookViewOptions();
  const copy: Record<keyof LogbookViewOptions, OptionCopy> = {
    combineRepeats: {
      label: t('mobile.logbook.viewOptions.combineRepeats'),
      description: t('mobile.logbook.viewOptions.combineRepeatsHint'),
    },
    headerDetails: {
      label: t('mobile.logbook.viewOptions.headerDetails'),
      description: t('mobile.logbook.viewOptions.headerDetailsHint'),
    },
    headerSocial: {
      label: t('mobile.logbook.viewOptions.headerSocial'),
      description: t('mobile.logbook.viewOptions.headerSocialHint'),
    },
    gradeStrip: {
      label: t('mobile.logbook.viewOptions.gradeStrip'),
      description: t('mobile.logbook.viewOptions.gradeStripHint'),
    },
    tickTime: {
      label: t('mobile.logbook.viewOptions.tickTime'),
      description: t('mobile.logbook.viewOptions.tickTimeHint'),
    },
    videos: {
      label: t('mobile.logbook.viewOptions.videos'),
      description: t('mobile.logbook.viewOptions.videosHint'),
    },
    social: {
      label: t('mobile.logbook.viewOptions.social'),
      description: t('mobile.logbook.viewOptions.socialHint'),
    },
  };
  const isDefault = LOGBOOK_VIEW_OPTION_KEYS.every((key) => options[key] === DEFAULT_LOGBOOK_VIEW_OPTIONS[key]);

  return (
    <Sheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      onClose={onClose}
      header={
        <SheetTopBar title={t('mobile.logbook.viewOptions.title')} leading={{ kind: 'close', onPress: onClose }} />
      }
    >
      <View style={styles.body}>
        <InsetGroupedList separatorInset="gutter">
          {LOGBOOK_VIEW_OPTION_KEYS.map((key) => (
            <SwitchRow
              key={key}
              label={copy[key].label}
              description={copy[key].description}
              wrapDescription
              value={options[key]}
              onValueChange={(next) => setOption(key, next)}
            />
          ))}
        </InsetGroupedList>
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow
            label={t('mobile.logbook.viewOptions.restoreDefaults')}
            onPress={resetLogbookViewOptions}
            disabled={isDefault}
          />
        </InsetGroupedList>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingBottom: spacing[6], gap: spacing[5] },
});
