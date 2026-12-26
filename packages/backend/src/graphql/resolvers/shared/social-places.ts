import { and, inArray, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/** Something that likes and comments are written at. */
export type SocialPlace = { entityType: string; entityId: string };

export const placeKey = ({ entityType, entityId }: SocialPlace) => `${entityType}:${entityId}`;

/** Rows of a table with an entity type and id that are at one of these places. */
export function isAtPlace(
  { entityType, entityId }: { entityType: SQLWrapper; entityId: SQLWrapper },
  places: readonly SocialPlace[],
): SQL {
  const types = [...new Set(places.map((place) => place.entityType))];
  const perType = types.map((type) => {
    const ids = places.flatMap((place) => (place.entityType === type ? [place.entityId] : []));
    return and(sql`${entityType} = ${type}`, inArray(entityId, ids));
  });
  return or(...perType) ?? sql`false`;
}
