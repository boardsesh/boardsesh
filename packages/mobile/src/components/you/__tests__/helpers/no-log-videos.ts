import { vi } from 'vitest';

// For suites about the whole logbook. Import it before the logbook. The videos on the logs have suites of their own.
vi.mock('../../../climb-videos/use-log-extras', () => import('../../../../../test/log-videos-stub'));
vi.mock('../../../climb-videos/use-log-videos', () => import('../../../../../test/log-videos-stub'));
vi.mock('../../../climb-videos/use-row-videos', () => import('../../../../../test/log-videos-stub'));
vi.mock('../../../climb-videos/use-play-logbook', () => import('../../../../../test/log-videos-stub'));
vi.mock('../../../climb-videos/LogVideoThumb', () => import('../../../../../test/log-videos-stub'));
// And no likes and comments on them either.
vi.mock('../../use-logbook-social', () => import('../../../../../test/logbook-social-stub'));
