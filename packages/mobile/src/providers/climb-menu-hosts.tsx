import type { ReactNode } from 'react';
import { VideoPostHost } from '../components/video-post/VideoPostHost';
import { DrawerHostProvider } from './drawer-host-provider';

/**
 * The drawer host, whose climb menus open from anywhere in the app, and around it the video picker those
 * menus and the tablet's player pane share. The player route has a `VideoPostHost` of its own.
 */
export function ClimbMenuHosts({ children }: { children: ReactNode }) {
  return (
    <VideoPostHost isPane>
      <DrawerHostProvider>{children}</DrawerHostProvider>
    </VideoPostHost>
  );
}
