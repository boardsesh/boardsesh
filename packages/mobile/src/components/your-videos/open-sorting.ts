import type { Archive } from '../../lib/attempts/use-archive';
import { openReview } from '../attempts/open-review';

/** From "N videos to sort" to wherever the climber gives them a climb and a result. The only way there from here. */
export const openSorting = (archive: Archive) => openReview(archive, 'resume', 'library');
