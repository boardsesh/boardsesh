import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { spacing } from '../../theme/tokens';
import { BottomActionBar } from '../BottomActionBar';

export type PrivacyConsentViewProps = {
  /** Both answers wait while the stored choice loads, and after one is picked. */
  choicesDisabled: boolean;
  onAllow: () => void;
  onDeny: () => void;
  onOpenPrivacyPolicy: () => void;
};

/**
 * The analytics question on first launch. A decision screen: two answers of
 * equal standing and nothing to edit, so both sit pinned at the bottom with
 * equal weight (BottomActionBar), not in a top bar. See
 * docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".
 *
 * Prop-driven so a story renders it; `app/privacy-consent.tsx` owns the choice.
 */
export function PrivacyConsentView({ choicesDisabled, onAllow, onDeny, onOpenPrivacyPolicy }: PrivacyConsentViewProps) {
  const { t } = useTranslation('consent');
  const { systemColors: colors } = useTheme();
  const styles = useTypographyStyles(createStyles);
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.backing}>
        <View style={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.label }]}>
            {t('mobileTitle')}
          </Text>
          <Text style={[styles.body, { color: colors.secondaryLabel }]}>
            {t('mobileBody')}
            {/* The browser app shares its consent cookie with www, where analytics
                also runs the Meta and Reddit ad pixels. */}
            {Platform.OS === 'web' ? ` ${t('adMeasurement')}` : null}
          </Text>
          <Text accessibilityRole="link" onPress={onOpenPrivacyPolicy} style={[styles.link, { color: colors.accent }]}>
            {t('privacyLink')}
          </Text>
        </View>
      </ScrollView>
      <BottomActionBar
        placement="screen"
        testID="privacy-consent-answers"
        actions={[
          { title: t('allow'), onPress: onAllow, disabled: choicesDisabled },
          { title: t('deny'), onPress: onDeny, disabled: choicesDisabled },
        ]}
      />
    </View>
  );
}

const createStyles = (typography: TypographyScale) =>
  StyleSheet.create({
    root: { flex: 1 },
    scroll: { flex: 1 },
    backing: { flexGrow: 1, justifyContent: 'center', padding: spacing[6] },
    content: { width: '100%', maxWidth: 520, alignSelf: 'center', gap: spacing[4] },
    title: { ...typography.title1 },
    body: { ...typography.body },
    link: { ...typography.callout, paddingVertical: spacing[3], textAlign: 'center' },
  });
