import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { logExtras } from '../../lib/climb-videos/log-extras';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { audienceWord } from './audience-word';
import { useLogExtras } from './use-log-extras';
import { usePostFates } from './use-post-fates';

const NO_LOGS: readonly string[] = [];

/**
 * "Only you" or "Followers" for a live video of the climber themselves, when not everyone can watch it. A video has
 * no audience of its own: it is that of its log, so this first has to know which log that is.
 */
export function useOwnVideoAudience({ id, isMine, stage }: ShownVideo, isOn: boolean): string | null {
  const { t } = useTranslation('video');
  const isAsking = isOn && isMine && stage.kind === 'live';
  const [fate] = usePostFates([id], isAsking);
  const logUuid = fate?.kind === 'there' ? (fate.row.logUuid ?? null) : null;
  const logs = useMemo(() => (logUuid === null ? NO_LOGS : [logUuid]), [logUuid]);
  useLogExtras(logs, isAsking && logUuid !== null);
  const subscribe = useCallback((listener: () => void) => logExtras.subscribe(logs, listener), [logs]);
  const read = () => (logUuid === null ? null : (logExtras.get(logUuid)?.audience ?? null));
  return audienceWord(useSyncExternalStore(subscribe, read, read), t);
}
