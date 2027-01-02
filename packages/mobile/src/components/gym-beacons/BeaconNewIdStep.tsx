import { memo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useTranslation } from 'react-i18next';
import { splitEddystoneUid } from '@boardsesh/gym-beacons';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { hapticLight } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Card } from '../Card';
import { Text } from '../Text';

/**
 * An ID of its own for a new beacon, in the two parts that the beacon makers' apps ask for. Every beacon leaves the
 * factory with the same one.
 */
export const BeaconNewIdStep = memo(function BeaconNewIdStep({ uid }: { uid: string }) {
  const { t } = useTranslation('boards');
  const bottomInset = useWindowBottomInset();
  const { namespace, instance } = splitEddystoneUid(uid);
  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottomInset + spacing[4] }]}>
      <Text variant="subheadline" tone="secondary">
        {t('mobile.gymBeacons.newId.body')}
      </Text>
      <IdPart label={t('mobile.gymBeacons.newId.namespace')} part={namespace} />
      <IdPart label={t('mobile.gymBeacons.newId.instance')} part={instance} />
      <Text variant="footnote" tone="secondary">
        {t('mobile.gymBeacons.newId.each')}
      </Text>
    </ScrollView>
  );
});

function IdPart({ label, part }: { label: string; part: string }) {
  const { t } = useTranslation('boards');
  const [isCopied, setIsCopied] = useState(false);
  const copy = async () => {
    hapticLight();
    // The browser answers false when it may not copy.
    setIsCopied(await Clipboard.setStringAsync(part).catch(() => false));
  };
  return (
    <Card>
      <View style={styles.part}>
        <View style={styles.words}>
          <Text variant="footnote" tone="secondary">
            {label}
          </Text>
          <Text variant="body" selectable>
            {part}
          </Text>
        </View>
        <Button
          title={isCopied ? t('mobile.gymBeacons.newId.copied') : t('mobile.gymBeacons.newId.copy')}
          accessibilityLabel={t('mobile.gymBeacons.newId.copyPart', { part: label })}
          variant="tonal"
          size="small"
          onPress={() => void copy()}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing[3], padding: spacing[4] },
  part: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  words: { flex: 1, minWidth: 0, gap: spacing[1] },
});
