import { useMemo, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PublicUserProfile } from '@boardsesh/shared-schema';
import type { useProfileShareOptions } from '../../hooks/use-profile-share-options';
import { useIsBlocked } from '../../lib/user-blocks/use-blocked-users';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { topBarFor } from '../../theme/top-bar';
import { AppMenu } from '../AppMenu';
import { ShareIconButton } from '../ShareIconButton';
import { useBlockClimber, type ClimberToBlock } from '../user-blocks/use-block-climber';

type ShareProfile = ComponentProps<typeof ShareIconButton>;

type ProfileHeaderOptions = {
  /** Undefined until this climber has answered. */
  profile: Pick<PublicUserProfile, 'id' | 'displayName' | 'avatarUrl'> | undefined;
  /** Undefined when signed out, and until we know. */
  viewerId: string | undefined;
  share: ReturnType<typeof useProfileShareOptions>;
};

/**
 * What a climber's page has at the end of its bar: Share for a public one, and ⋯ on anybody else's.
 * Undefined when there is nothing, so the bar draws no empty button.
 */
export function useProfileHeaderActions({
  profile,
  viewerId,
  share,
}: ProfileHeaderOptions): (() => ReactNode) | undefined {
  const { id, displayName = null, avatarUrl = null } = profile ?? {};
  const isTheirs = id !== undefined && viewerId !== undefined && id !== viewerId;
  return useMemo(() => {
    const climber = isTheirs ? { id, displayName, avatarUrl } : null;
    const { url } = share;
    if (climber === null && !url) {
      return undefined;
    }
    return () => <ProfileHeaderActions share={url ? { ...share, url } : null} climber={climber} />;
  }, [id, displayName, avatarUrl, isTheirs, share]);
}

function ProfileHeaderActions({ share, climber }: { share: ShareProfile | null; climber: ClimberToBlock | null }) {
  return (
    <View style={styles.row}>
      {share ? <ShareIconButton {...share} appearance="nativeHeader" /> : null}
      {climber ? <ProfileMenu climber={climber} /> : null}
    </View>
  );
}

/** The page under it shows what became of a block, so nothing more is said about it here. */
function ProfileMenu({ climber }: { climber: ClimberToBlock }) {
  const { t } = useTranslation('settings');
  const { t: you } = useTranslation('you');
  const { variant } = useTheme();
  const isBlocked = useIsBlocked(climber.id);
  const { words, isWorking, askToBlock, unblock } = useBlockClimber(climber);
  const actions = useMemo(
    () => [
      isBlocked
        ? { label: words.unblock, systemIcon: 'person.crop.circle.badge.checkmark', disabled: isWorking }
        : { label: words.block, systemIcon: 'nosign', destructive: true, disabled: isWorking },
    ],
    [isBlocked, words, isWorking],
  );
  return (
    <AppMenu
      iconName="more"
      iconAppearance="plain"
      anchorSize={topBarFor(variant).nativeBarGlyphFrame}
      accessibilityLabel={t('block.more', { name: climber.displayName?.trim() || you('mobile.unknownName') })}
      actions={actions}
      onSelectIndex={() => void (isBlocked ? unblock() : askToBlock())}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
