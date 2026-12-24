import { UserAvatarToolbarActionView } from './UserAvatarToolbarActionView';
import { useHeaderProfile } from './use-header-profile';
import { useUserDrawer } from './UserDrawerProvider';

export function UserAvatarToolbarAction({ variant }: { variant: 'glass' | 'material' }) {
  const { openUserDrawer } = useUserDrawer();
  const { name, avatarUrl } = useHeaderProfile();
  return (
    <UserAvatarToolbarActionView variant={variant} avatarName={name} avatarUrl={avatarUrl} onPress={openUserDrawer} />
  );
}
