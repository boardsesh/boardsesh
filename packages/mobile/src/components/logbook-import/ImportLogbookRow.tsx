import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArtRow } from '../ArtRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { IconTile } from './logbook-import-chrome';

function openImportLogbook() {
  router.push({ pathname: '/import-logbook', params: { entry: 'connected_apps' } });
}

/** Connected apps' top row: one way into "Bring your logbook". Nothing while its flag is off. */
export function ImportLogbookRow({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation('settings');
  const enabled = useLogbookImportOnboardingEnabled();
  if (!enabled) {
    return null;
  }
  return (
    <View style={style}>
      <InsetGroupedList>
        <ArtRow
          testID="settings-import-logbook"
          art={<IconTile name="transfer" />}
          artSize="regular"
          title={t('importLogbook.settingsRow.title')}
          subtitle={t('importLogbook.settingsRow.detail')}
          accessory="chevron"
          onPress={openImportLogbook}
        />
      </InsetGroupedList>
    </View>
  );
}
