import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArtRow } from '../ArtRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { brandName } from './logbook-import-copy';
import { IconTile, ListFootnote, LogbookImportPage, logbookImportStyles } from './logbook-import-chrome';

export type KilterForkPageProps = {
  /** The Kilter app: sign in, and new sends keep coming. */
  onEmail: () => void;
  /** The old Kilter app: bring its export file over once. */
  onUsername: () => void;
  onBack: () => void;
};

/** Kilter is the one brand with two apps, so it asks which one before anything else. */
export function KilterForkPage({ onEmail, onUsername, onBack }: KilterForkPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  return (
    <LogbookImportPage
      testID="import-logbook-kilter-fork"
      topBar={<SheetTopBar title={brandName('kilter')} leading={{ kind: 'back', onPress: onBack }} />}
    >
      <View style={logbookImportStyles.header}>
        <Text variant="title1" accessibilityRole="header">
          {t('importLogbook.kilterFork.heading')}
        </Text>
        <Text variant="body" color={systemColors.secondaryLabel}>
          {t('importLogbook.kilterFork.body')}
        </Text>
      </View>
      <View style={logbookImportStyles.list}>
        <InsetGroupedList>
          <ArtRow
            testID="import-logbook-kilter-email"
            art={<IconTile name="mail" />}
            artSize="regular"
            title={t('importLogbook.kilterFork.email')}
            subtitle={t('importLogbook.kilterFork.emailDetail')}
            accessory="chevron"
            onPress={onEmail}
          />
          <ArtRow
            testID="import-logbook-kilter-username"
            art={<IconTile name="person" />}
            artSize="regular"
            title={t('importLogbook.kilterFork.username')}
            subtitle={t('importLogbook.kilterFork.usernameDetail')}
            accessory="chevron"
            onPress={onUsername}
          />
        </InsetGroupedList>
        <ListFootnote>{t('importLogbook.kilterFork.footer')}</ListFootnote>
      </View>
    </LogbookImportPage>
  );
}
