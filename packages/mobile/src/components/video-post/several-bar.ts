import type { ComponentProps } from 'react';
import type { SeveralDraft } from './open-post-video';
import type { PostPage } from './PostPage';

type Coming = { several: SeveralDraft['several']; post: string; onClose: () => void };

/**
 * The bar until there is something to show. Of several nobody knows yet whose page comes first, if there is one at
 * all, so only a send on its own has its name here.
 */
export const severalBar = ({ several, post, onClose }: Coming): ComponentProps<typeof PostPage>['bar'] => ({
  title: ('ids' in several && several.ids.length === 1 && several.climbName) || post,
  leading: { kind: 'close', onPress: onClose },
});
