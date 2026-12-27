import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { VideoRail } from './VideoRail';

type AttemptRailProps = {
  /** Null while there is no video to edit. */
  onEdit: (() => void) | null;
  /** Something else is being done with the video. */
  isTaken: boolean;
  /** `RailClimb`. Null where they hid it, and where the climb is not known. */
  climb: ReactNode;
};

/**
 * What stands beside a private attempt. The one place that decides where Trim and crop is. It is not one of the
 * buttons that can be hidden in Settings: those are about videos on Boardsesh, and this is the only way to the trim.
 */
export function AttemptRail({ onEdit, isTaken, climb }: AttemptRailProps) {
  const { t } = useTranslation('video');
  return (
    <VideoRail
      buttons={[
        ...(onEdit
          ? [
              {
                key: 'edit',
                icon: 'crop' as const,
                label: t('yours.trimCrop'),
                wraps: true,
                disabled: isTaken,
                onPress: onEdit,
              },
            ]
          : []),
        ...(climb ? [{ key: 'climb', picture: climb }] : []),
      ]}
    />
  );
}
