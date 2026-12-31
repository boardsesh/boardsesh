/**
 * A type of the server's schema as an operation answers it. The generated types let a field that can be
 * null be left out as well. We ask for every field, so here none of them can be. The log a video is on, its
 * links elsewhere, its large cover and the size of the wall are not in every answer: `ClimbVideo` and
 * `ClimbVideoBoardChoices` say where they are.
 */
export type ServerAnswer<Type> = Type extends readonly (infer Item)[]
  ? readonly ServerAnswer<Item>[]
  : Type extends object
    ? {
        [
          Field in keyof Type as Exclude<
            Field,
            '__typename' | 'logUuid' | 'linksElsewhere' | 'largePosterUrl' | WallSize
          >
        ]-?: ServerAnswer<Exclude<Type[Field], undefined>>;
      }
    : Type;

/** Missing from an older server. A board itself never needs its size here. */
type WallSize = 'wallSize' | 'wallSizes' | 'wallSizeId';
