import { Fragment, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { announceQueued } from '../../lib/announce-queued';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type Props = {
  /** In the bar. What the climber was doing. */
  doing: string;
  title: string;
  lines: readonly string[];
  /** After the first line, which it shows. */
  preview?: ReactNode;
  busy: boolean;
  notice?: string | null;
  onContinue: () => void;
  onClose: () => void;
  testID?: string;
  children?: ReactNode;
};

/** What happens to the climber's videos, before the phone asks for its access. */
export function PhotosIntro({
  doing,
  title,
  lines,
  preview,
  busy,
  notice = null,
  onContinue,
  onClose,
  testID,
  children,
}: Props) {
  const { t } = useTranslation('video');
  const { top, bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  // Only an iPhone gets here, and that reads no live region.
  useEffect(() => AccessibilityInfo.announceForAccessibility(title), [title]);
  useEffect(() => {
    if (notice) {
      announceQueued(notice);
    }
  }, [notice]);
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>
        <ReadableColumn style={styles.fill}>
          <SheetTopBar
            // Beside Continue, large text leaves room for one short word.
            title={fontScale > 1.3 ? t('bulk.title') : doing}
            leading={{ kind: 'close', onPress: onClose, disabled: busy }}
            trailing={{
              label: t('linked.continue'),
              kind: 'forward',
              prominent: true,
              onPress: onContinue,
              loading: busy,
              testID,
            }}
          />
          <ScrollView
            contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[4] }]}
            alwaysBounceVertical={false}
          >
            <Text variant="title1" emphasized accessibilityRole="header" color={colors.label}>
              {title}
            </Text>
            {lines.map((line, index) => (
              <Fragment key={line}>
                <Text variant="body" color={colors.secondaryLabel}>
                  {line}
                </Text>
                {index === 0 ? preview : null}
              </Fragment>
            ))}
            {notice ? (
              <Text variant="body" color={colors.label} accessibilityRole="alert">
                {notice}
              </Text>
            ) : null}
            {children}
          </ScrollView>
        </ReadableColumn>
      </View>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  fill: { flex: 1 },
  content: { flexGrow: 1, gap: spacing[4], padding: spacing[4], paddingTop: spacing[6] },
});
