import { useArchive } from '../lib/attempts/use-archive';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { AccessibleTextInput as TextInput } from './AccessibleTextInput';
import { useTypographyStyles, type TypographyScale } from '../hooks/use-typography-styles';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View, type ColorValue } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ClientError } from 'graphql-request';
import { useTheme } from '../providers/theme-provider';
import { useToast } from '../providers/toast-provider';
import { useAuth } from '../providers/auth-provider';
import { useKeyboardHeight } from '../hooks/use-keyboard-height';
import { useBottomChromeMetrics } from '../hooks/use-bottom-chrome-metrics';
import { useDeleteAccount, useDeleteAccountInfo } from '../lib/graphql/hooks';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../lib/auth-store';
import { borderRadius, spacing } from '../theme/tokens';
import { reportError } from '../lib/error-reporting';
import { Text, type TextVariant } from './Text';
import { SwitchRow } from './SwitchRow';
import { useHeaderActions } from '../hooks/use-header-actions';

const CONFIRM_PHRASE = 'DELETE';

/**
 * Renders a translation string that contains `<strong>…</strong>` emphasis
 * (e.g. `deleteAccount.dialog.confirmInstruction`) natively in React Native.
 * Web uses react-i18next's `<Trans>` for this; mobile has no `<Trans>` usage,
 * so we split on the tag and bold the captured segment. Splitting on a
 * capturing group puts the emphasised text at the odd indices.
 */
function EmphasizedText({
  text,
  variant = 'body',
  color,
}: {
  text: string;
  variant?: TextVariant;
  color?: ColorValue;
}) {
  const styles = useTypographyStyles(createStyles);
  const segments = text.split(/<strong>(.*?)<\/strong>/g);
  return (
    <Text variant={variant} color={color}>
      {segments.map((segment, index) =>
        index % 2 === 1 ? (
          <Text key={index} variant={variant} color={color} style={styles.bold}>
            {segment}
          </Text>
        ) : (
          segment
        ),
      )}
    </Text>
  );
}

export function DeleteAccountScreen() {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const { showToast } = useToast();
  const { signOut } = useAuth();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const headerHeight = useHeaderHeight();
  const keyboardHeight = useKeyboardHeight(Platform.OS === 'android');

  const [confirmText, setConfirmText] = useState('');
  const [removeSetterName, setRemoveSetterName] = useState(false);
  // Held true through the post-mutation signOut too, so the buttons stay
  // disabled until the auth provider unmounts this screen (redirect to login).
  const [isDeleting, setIsDeleting] = useState(false);

  const archive = useArchive();
  const infoQuery = useDeleteAccountInfo();
  const deleteAccount = useDeleteAccount();

  // On a failed info fetch, `data` is undefined → treat as no published climbs
  // (hide the setter-name option) but still allow deletion, matching web.
  const publishedClimbCount = infoQuery.data ?? 0;
  const hasPublishedClimbs = publishedClimbCount > 0;
  const isConfirmed = confirmText === CONFIRM_PHRASE;

  const handleDelete = async () => {
    // Block until the climb-info fetch settles: while it's loading,
    // publishedClimbCount reads as 0, so the setter-name option is hidden. Letting
    // the delete through here would submit removeSetterName:false and leave the
    // setter name on preserved climbs without the user ever seeing the choice.
    if (!isConfirmed || isDeleting || infoQuery.isLoading) {
      return;
    }
    const credentialGeneration = captureAuthCredentialGeneration();
    let accountDeleted = false;
    try {
      setIsDeleting(true);
      const deletion = await deleteAccount.mutateAsync({ input: { removeSetterName }, credentialGeneration });
      if (!deletion.deleted) {
        throw new Error('Account deletion was not confirmed');
      }
      accountDeleted = true;
      if (!isAuthCredentialGenerationCurrent(deletion.intent.credentialGeneration)) {
        setConfirmText('');
        setRemoveSetterName(false);
        setIsDeleting(false);
        return;
      }
      // Account gone — sign out. The auth provider clears local state and flips
      // isAuthenticated → false, which redirects to /auth/login (no manual nav).
      // signOut's revoke is best-effort, so this resolves even though the
      // session was just deleted server-side.
      await signOut('account_deleted', deletion.intent);
      // A newer owner may have won at the provider's own async guard. If the
      // screen remains mounted, require a new confirmation for that owner.
      setConfirmText('');
      setRemoveSetterName(false);
      setIsDeleting(false);
    } catch (error) {
      if (!isAuthCredentialGenerationCurrent(credentialGeneration)) {
        setConfirmText('');
        setRemoveSetterName(false);
        setIsDeleting(false);
        return;
      }
      reportError(error);
      // The account is already gone; only the local sign-out cleanup failed.
      // Showing a "deletion failed" toast or re-enabling the form would be
      // misleading — a now-stale token will 401 and the interceptor's forced
      // sign-out redirects to login. Distinguish this from a real (pre-mutation)
      // deletion failure, which should surface the error and let the user retry.
      if (accountDeleted) {
        return;
      }
      let message = t('deleteAccount.error');
      if (error instanceof ClientError) {
        const serverMessage = error.response?.errors?.[0]?.message;
        if (serverMessage) {
          message = serverMessage;
        }
      }
      showToast(message, 'error');
      setIsDeleting(false);
    }
  };

  // The confirm is the header's trailing action, in red: back is the way out,
  // so there is no Cancel. It stays disabled until the typed confirmation
  // matches. See docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".
  useHeaderActions({
    trailing: {
      kind: 'confirm',
      destructive: true,
      label: t('common:actions.delete'),
      accessibilityLabel: t('deleteAccount.dialog.confirm'),
      disabled: !isConfirmed || isDeleting || infoQuery.isLoading,
      loading: isDeleting,
      onPress: () => {
        void handleDelete();
      },
    },
  });

  // Grouped like the native settings pages: each control in a card, the prose as
  // the footer under it.
  return (
    <KeyboardAvoidingView
      keyboardVerticalOffset={headerHeight}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.flex}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: systemColors.groupedBackground }}
        contentContainerStyle={[styles.container, { paddingBottom: scrollBottomPadding + spacing[4] + keyboardHeight }]}
        keyboardShouldPersistTaps="handled"
      >
        {archive ? (
          <Text variant="body" accessibilityRole="alert">
            {t('video:storage.account')}
          </Text>
        ) : null}
        {infoQuery.isLoading ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footer}>
            {t('deleteAccount.dialog.checking')}
          </Text>
        ) : null}

        {hasPublishedClimbs ? (
          <View style={styles.section}>
            <View
              style={[styles.card, styles.cardPadded, { backgroundColor: systemColors.secondaryGroupedBackground }]}
            >
              <SwitchRow
                label={t('deleteAccount.dialog.removeSetterName')}
                value={removeSetterName}
                onValueChange={setRemoveSetterName}
                disabled={isDeleting}
              />
            </View>
            <View style={styles.footer}>
              <EmphasizedText
                text={t('deleteAccount.dialog.publishedClimbs', { count: publishedClimbCount })}
                variant="footnote"
                color={systemColors.secondaryLabel}
              />
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
          <View style={[styles.card, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
            <TextInput
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!isDeleting}
              value={confirmText}
              onChangeText={setConfirmText}
              placeholder={t('deleteAccount.dialog.confirmPlaceholder')}
              placeholderTextColor={systemColors.tertiaryLabel}
              accessibilityLabel={t('deleteAccount.dialog.confirmPlaceholder')}
              style={[styles.input, { color: systemColors.label }]}
            />
          </View>
          <View style={[styles.footer, styles.footerParagraphs]}>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('deleteAccount.dialog.warning')}
            </Text>
            <EmphasizedText
              text={t('deleteAccount.dialog.confirmInstruction')}
              variant="footnote"
              color={systemColors.secondaryLabel}
            />
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    flex: { flex: 1 },
    container: {
      width: '100%',
      maxWidth: 672,
      alignSelf: 'center',
      flexGrow: 1,
      paddingTop: spacing[4],
      gap: spacing[6],
    },
    section: {
      gap: spacing[2],
    },
    card: {
      overflow: 'hidden',
      borderRadius: borderRadius.lg,
      marginHorizontal: spacing[4],
    },
    cardPadded: {
      padding: spacing[3],
    },
    footer: {
      paddingHorizontal: spacing[4],
    },
    footerParagraphs: {
      gap: spacing[2],
    },
    input: {
      minHeight: 44,
      paddingHorizontal: spacing[4],
      paddingVertical: spacing[3],
      fontSize: textStyles.body.fontSize,
    },
    bold: {
      fontWeight: '700',
    },
  });
