import type { R2BucketDesired, R2Cors } from './config';
import { VIDEO_PREVIEW_LIFECYCLE_RULE } from './r2-lifecycle';

export function videoBuckets(publicRead: R2Cors): readonly R2BucketDesired[] {
  return [
    // Only the playback Worker may serve climbers' clips. Neither bucket has public URLs.
    {
      name: 'boardsesh-beta-sources',
      customDomain: null,
      r2DevDomainEnabled: false,
      lifecycleRule: {
        id: 'boardsesh-beta-sources-7d',
        enabled: true,
        conditions: { prefix: 'uploads/' },
        deleteObjectsTransition: { condition: { type: 'Age', maxAge: 7 * 86400 } },
      },
    },
    { name: 'boardsesh-beta-playback', customDomain: null, r2DevDomainEnabled: false },
    // Marketing media. Asset import credentials must not be able to change a publication receipt.
    { name: 'boardsesh-video-assets', customDomain: null, r2DevDomainEnabled: false },
    { name: 'boardsesh-video-state', customDomain: null, r2DevDomainEnabled: false },
    {
      name: 'boardsesh-video-previews',
      customDomain: 'video-previews.boardsesh.com',
      r2DevDomainEnabled: false,
      cors: publicRead,
      lifecycleRule: VIDEO_PREVIEW_LIFECYCLE_RULE,
    },
    {
      name: 'boardsesh-videos',
      customDomain: 'videos.boardsesh.com',
      r2DevDomainEnabled: false,
      cors: publicRead,
    },
  ];
}
