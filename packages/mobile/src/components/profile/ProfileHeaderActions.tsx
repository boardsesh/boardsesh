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
import type { AppMenuAction } from '../AppMenu.types';
import { ShareIconButton } from '../ShareIconButton';
import { useBlockClimber, type ClimberToBlock } from '../user-blocks/use-block-climber';
import { useClimberReportWords } from '../user-reports/use-climber-report-words';
import { useReportClimber } from '../user-reports/use-report-climber';

type ShareProfile = ComponentProps<typeof ShareIconButton>;
type OnReport = ReturnType<typeof useReportClimber>['open'];
type MenuEntry = { action: AppMenuAction; run: () => void };

type ProfileHeaderOptions = {
  /** Undefined until this climber has answered. */
  profile: Pick<PublicUserProfile, 'id' | 'displayName' | 'avatarUrl'> | undefined;
  /** Undefined when signed out, and until we know. */
  viewerId: string | undefined;
  share: ReturnType<typeof useProfileShareOptions>;
};

type ProfileHeader = {
  /** Undefined when there is nothing, so the bar draws no empty button. */
  headerRight: (() => ReactNode) | undefined;
  /** What the ⋯ opens. Render it beside the page, whatever the page shows. */
  sheet: ReactNode;
};

/** What a climber's page has at the end of its bar: Share for a public one, and ⋯ on anybody else's. */
export function useProfileHeaderActions({ profile, viewerId, share }: ProfileHeaderOptions): ProfileHeader {
  const { id, displayName = null, avatarUrl = null } = profile ?? {};
  const isTheirs = id !== undefined && viewerId !== undefined && id !== viewerId;
  const { open: onReport, sheet } = useReportClimber();
  const headerRight = useMemo(() => {
    const climber = isTheirs ? { id, displayName, avatarUrl } : null;
    const { url } = share;
    if (climber === null && !url) {
      return undefined;
    }
    return () => <ProfileHeaderActions share={url ? { ...share, url } : null} climber={climber} onReport={onReport} />;
  }, [id, displayName, avatarUrl, isTheirs, share, onReport]);
  return { headerRight, sheet };
}

type ProfileHeaderActionsProps = { share: ShareProfile | null; climber: ClimberToBlock | null; onReport: OnReport };

function ProfileHeaderActions({ share, climber, onReport }: ProfileHeaderActionsProps) {
  return (
    <View style={styles.row}>
      {share ? <ShareIconButton {...share} appearance="nativeHeader" /> : null}
      {climber ? <ProfileMenu climber={climber} onReport={onReport} /> : null}
    </View>
  );
}

/** The page under it shows what became of a block, so nothing more is said about it here. */
function ProfileMenu({ climber, onReport }: { climber: ClimberToBlock; onReport: OnReport }) {
  const { t } = useTranslation('settings');
  const { t: you } = useTranslation('you');
  const { variant } = useTheme();
  const isBlocked = useIsBlocked(climber.id) === true;
  const { words, isWorking, askToBlock, unblock } = useBlockClimber(climber);
  const { action: reportWords } = useClimberReportWords();
  const entries = useMemo<MenuEntry[]>(
    () => [
      {
        action: { label: reportWords(climber.displayName), systemIcon: 'flag' },
        run: () => onReport(climber, isBlocked),
      },
      isBlocked
        ? {
            action: { label: words.unblock, systemIcon: 'person.crop.circle.badge.checkmark', disabled: isWorking },
            run: () => void unblock(),
          }
        : {
            action: { label: words.block, systemIcon: 'nosign', destructive: true, disabled: isWorking },
            run: () => void askToBlock(),
          },
    ],
    [reportWords, climber, onReport, isBlocked, words, isWorking, askToBlock, unblock],
  );
  const actions = useMemo(() => entries.map(({ action }) => action), [entries]);
  return (
    <AppMenu
      iconName="more"
      iconAppearance="plain"
      anchorSize={topBarFor(variant).nativeBarGlyphFrame}
      accessibilityLabel={t('block.more', { name: climber.displayName?.trim() || you('mobile.unknownName') })}
      actions={actions}
      onSelectIndex={(index) => entries[index]?.run()}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
