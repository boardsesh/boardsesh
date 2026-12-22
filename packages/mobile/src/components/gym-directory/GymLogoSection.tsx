import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { avatarFallbackFill } from '../../theme/colors';
import { borderRadius } from '../../theme/tokens';
import { GymLogo } from '../GymLogo';
import { Icon } from '../Icon';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { Text } from '../Text';
import type { GymLogoEditorStatus } from './use-gym-logo-editor';

/** The preview's side: the gym page header's logo size. */
const PREVIEW_SIZE = 56;

export type GymLogoSectionProps = {
  /** The gym's stored `logoUrl`, or null with none. */
  logoUrl: string | null | undefined;
  status: GymLogoEditorStatus;
  onChoose: () => void;
  onRemove: () => void;
};

/**
 * The gym editor's Logo group: the current logo (or an empty tile) with where
 * it shows, then Choose a logo or Replace logo, and Remove logo when there is
 * one. Only the gym editor renders it, which only people who can edit the gym
 * reach. The actions live in `useGymLogoEditor`; this only draws them.
 */
export function GymLogoSection({ logoUrl, status, onChoose, onRemove }: GymLogoSectionProps) {
  const { t } = useTranslation('boards');
  const { systemColors, variant, colorScheme } = useTheme();
  const hasLogo = Boolean(logoUrl?.trim());
  const busy = status !== 'idle';
  return (
    <InsetGroupedList separatorInset="gutter" testID="gym-logo-section">
      <View style={insetGroupedRowStyles.row}>
        <View style={styles.preview} testID={hasLogo ? 'gym-logo-preview' : 'gym-logo-empty'}>
          {/* Under the logo, so a file that fails to load leaves the empty tile. */}
          <View
            style={[
              styles.emptyTile,
              { backgroundColor: avatarFallbackFill[variant][colorScheme], borderColor: systemColors.separator },
            ]}
          >
            <Icon name="photo" size={22} color={systemColors.tertiaryLabel} />
          </View>
          {hasLogo ? (
            <View style={styles.logoLayer}>
              <GymLogo logoUrl={logoUrl} size={PREVIEW_SIZE} />
            </View>
          ) : null}
        </View>
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={insetGroupedRowStyles.text}>
          {t('mobile.gymEdit.logoHint')}
        </Text>
      </View>
      <InsetGroupedActionRow
        label={hasLogo ? t('mobile.gymEdit.logoReplace') : t('mobile.gymEdit.logoChoose')}
        onPress={onChoose}
        loading={status === 'uploading'}
        disabled={busy}
        testID="gym-logo-choose"
      />
      {hasLogo ? (
        <InsetGroupedActionRow
          label={t('mobile.gymEdit.logoRemove')}
          onPress={onRemove}
          destructive
          loading={status === 'removing'}
          disabled={busy}
          testID="gym-logo-remove"
        />
      ) : null}
    </InsetGroupedList>
  );
}

const styles = StyleSheet.create({
  preview: {
    width: PREVIEW_SIZE,
    height: PREVIEW_SIZE,
    flexShrink: 0,
  },
  emptyTile: {
    ...StyleSheet.absoluteFill,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLayer: {
    ...StyleSheet.absoluteFill,
  },
});
