import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { VideoRail } from './VideoRail';

type AttemptRailProps = {
  /** Null while there is no video to edit. */
  onEdit: (() => void) | null;
  /** `RailClimb`. Null where they hid it, and where the climb is not known. */
  climb: ReactNode;
};

/**
 * What stands beside a private attempt. The one place that decides where Edit is. It is not one of the buttons that
 * can be hidden in Settings: those are about videos on Boardsesh, and this is the only way to the trim.
 */
export function AttemptRail({ onEdit, climb }: AttemptRailProps) {
  const { t } = useTranslation('video');
  return (
    <VideoRail
      buttons={[
        ...(onEdit ? [{ key: 'edit', icon: 'edit' as const, label: t('attemptPage.edit'), onPress: onEdit }] : []),
        ...(climb ? [{ key: 'climb', picture: climb }] : []),
      ]}
    />
  );
}
