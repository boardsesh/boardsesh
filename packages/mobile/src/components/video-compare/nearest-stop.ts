/** The stop closest to a spot on the track, as its place in the list. -1 when none is within `reach`. */
export function nearestStop(stops: readonly number[], spot: number, reach: number): number {
  'worklet';
  let nearest = -1;
  let best = reach;
  for (let index = 0; index < stops.length; index += 1) {
    const gap = Math.abs(stops[index] - spot);
    if (gap <= best) {
      nearest = index;
      best = gap;
    }
  }
  return nearest;
}
