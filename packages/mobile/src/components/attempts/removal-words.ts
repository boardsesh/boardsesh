import type { TFunction } from 'i18next';
import type { planRemoval } from '../../lib/attempts/cleanup';
import type { Attempt } from '../../lib/attempts/types';
import { formatStorageSize } from '../../lib/format-storage-size';

type Removed = Pick<Awaited<ReturnType<typeof planRemoval>>[number], 'id' | 'bytes' | 'isElsewhere' | 'isLastCopy'>;

/**
 * The question before videos leave Boardsesh. It says which of them stay in the climber's photos, and which are gone for
 * good. `selected`: what they picked.
 */
export function removalWords(
  plan: readonly Removed[],
  selected: readonly Pick<Attempt, 'id' | 'link'>[],
  t: TFunction<'video'>,
): { title: string; message: string } {
  const last = plan.filter(({ isLastCopy }) => isLastCopy);
  const own = plan.filter(({ isElsewhere, isLastCopy }) => !isElsewhere && !isLastCopy);
  const linked = plan.length - own.length - last.length;
  const sizeOf = (clips: readonly Removed[]) => formatStorageSize(clips.reduce((sum, { bytes }) => sum + bytes, 0));
  if (plan.length === 1) {
    const title = t('storage.removeTitle', { count: 1 });
    if (linked > 0) {
      // They can have deleted it there too. Then nobody can say that it stays.
      const isThere = selected.some(({ id, link }) => id === plan[0].id && link === 'here');
      return { title, message: isThere ? t('storage.removeOne.stays') : t('storage.removeLinked', { count: 1 }) };
    }
    const size = sizeOf(plan);
    return {
      title,
      message: last.length > 0 ? t('storage.removeOne.last', { size }) : t('storage.removeOne.gone', { size }),
    };
  }
  return {
    title: t('storage.removeTitle', { count: plan.length }),
    message: [
      own.length > 0 && t('storage.removeBody', { count: own.length, size: sizeOf(own) }),
      last.length > 0 && t('storage.removeLast', { count: last.length, size: sizeOf(last) }),
      linked > 0 && t('storage.removeLinked', { count: linked }),
    ]
      .filter(Boolean)
      .join(' '),
  };
}
