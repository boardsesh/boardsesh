import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { realClimbName } from '../../lib/climb-name';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';

/** What to show for the name of a video's climb. It can have none yet, and is found later. */
export function useClimbName() {
  const { t } = useTranslation('session');
  return useCallback((name: string) => realClimbName(name) || t('detail.unknownClimb'), [t]);
}

/** The name of the climb a page is about. Without one, its videos have it as soon as it is found. */
export function useFoundName(project: AttemptProject | null, clips: readonly Attempt[]): string {
  const [found, setFound] = useState('');
  const opened = realClimbName(project?.climbName);
  const onVideo =
    project && !opened ? clips.map(({ climbName }) => realClimbName(climbName)).find((name) => name) : undefined;
  if (onVideo && onVideo !== found) {
    // Kept for a filter that has no videos.
    setFound(onVideo);
  }
  return opened || onVideo || found;
}
