import type { Gym } from '@boardsesh/shared-schema';

/**
 * Whether climbers can open a gym's public page: it is public and has a slug
 * (the page, its share link and its QR poster are addressed by slug). The one
 * rule behind every Share and Print poster in the app.
 */
export function isShareableGym<T extends Pick<Gym, 'slug' | 'isPublic'>>(gym: T): gym is T & { slug: string } {
  return gym.isPublic && typeof gym.slug === 'string' && gym.slug.trim().length > 0;
}
