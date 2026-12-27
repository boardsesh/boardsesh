import type { ComponentProps } from 'react';
import type { SeveralDraft } from './open-post-video';
import type { PostPage } from './PostPage';

type Coming = { several: SeveralDraft['several']; post: string; onClose: () => void };

/** The bar until the first page is there: that page's own when its climb is known. A session still has to be read. */
export const severalBar = ({ several, post, onClose }: Coming): ComponentProps<typeof PostPage>['bar'] =>
  'ids' in several
    ? { title: several.climbName, leading: { kind: 'cancel', onPress: onClose } }
    : { title: post, leading: { kind: 'close', onPress: onClose } };
