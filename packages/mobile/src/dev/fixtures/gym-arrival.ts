import type { UserBoard } from '@boardsesh/shared-schema';
import { storyUserBoard } from './gym-board-covers';

const FOIXARDA = { gymUuid: 'story-gym-foixarda', gymName: 'Climbat La Foixarda' };

/** The board at another gym than the climber's own (`STORY_COVERS_THREE`), for one who just walked in there. */
export const STORY_ARRIVAL_KILTER = storyUserBoard('kilter-original-12x12', {
  uuid: 'story-foixarda-kilter',
  name: 'Kilter Board Original',
  angle: 45,
  ...FOIXARDA,
});
/** Two boxes of one make there that say no serial: it can be either. */
export const STORY_ARRIVAL_MOONS: UserBoard[] = [
  storyUserBoard('moonboard-2016', { uuid: 'story-foixarda-moon', name: 'MoonBoard 2016', angle: 40, ...FOIXARDA }),
  storyUserBoard('moonboard-2024', { uuid: 'story-foixarda-moon-2', name: 'MoonBoard 2024', angle: 25, ...FOIXARDA }),
];
/** A wall at no gym. */
export const STORY_ARRIVAL_GARAGE = storyUserBoard('tension-2-mirror', {
  uuid: 'story-garage',
  name: 'Garage Tension',
  angle: 35,
  locationName: 'Home',
});
