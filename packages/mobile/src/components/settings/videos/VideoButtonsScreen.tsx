import { useMemo } from 'react';
import { Redirect } from 'expo-router';
import { MoreForm } from '../../MoreForm';
import { useRailSettings } from './use-rail-settings';
import { useSpeedSettings } from './use-speed-settings';
import { useVideosPage } from './use-videos-page';

/** Settings › Videos › Buttons beside a video, with the speeds, which are buttons on it too. */
export function VideoButtonsScreen() {
  const page = useVideosPage();
  if (page === null || page?.watches === false) {
    return <Redirect href="/settings/videos" />;
  }
  return page ? <VideoButtons /> : null;
}

/** The rows report their own changes. */
function VideoButtons() {
  const rail = useRailSettings();
  const speeds = useSpeedSettings();
  const model = useMemo(() => ({ sections: [rail, speeds] }), [rail, speeds]);
  return <MoreForm model={model} />;
}
