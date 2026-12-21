import type { TFunction } from 'i18next';
import type { CompLiveCategory } from '@boardsesh/graphql/operations/comp-live';
import { confirmsFirst, type CompControlMove } from '../../lib/comps/comp-console-model';
import { confirmCompAction, type CompConfirmCopy } from '../comp-setup/comp-confirm';

type CompsT = TFunction<'comps'>;

/** What the confirm says for a move that asks first, or null for one that doesn't. */
export function controlConfirmCopy(
  t: CompsT,
  move: CompControlMove,
  category: Pick<CompLiveCategory, 'liveRung'>,
  categoryName: string,
): CompConfirmCopy | null {
  if (!confirmsFirst(move, category)) {
    return null;
  }
  const cancel = t('console.confirm.keep');
  const confirm = t(`console.move.${move}`);
  switch (move) {
    case 'advanceCompRung':
      return {
        title: t('console.confirm.advanceCompRungTitle'),
        body: t('console.confirm.advanceCompRungBody', { count: category.liveRung?.inCount ?? 0 }),
        confirm,
        cancel,
        destructive: true,
      };
    case 'swapCompRung':
      return {
        title: t('console.confirm.swapCompRungTitle'),
        body: t('console.confirm.swapCompRungBody'),
        confirm,
        cancel,
      };
    case 'skipCompRung':
      return {
        title: t('console.confirm.skipCompRungTitle'),
        body: t('console.confirm.skipCompRungBody'),
        confirm,
        cancel,
        destructive: true,
      };
    case 'endCompCategory':
      return {
        title: t('console.confirm.endCompCategoryTitle', { name: categoryName }),
        body: t('console.confirm.endCompCategoryBody'),
        confirm,
        cancel,
      };
    case 'publishCompCategory':
      return {
        title: t('console.confirm.publishCompCategoryTitle', { name: categoryName }),
        body: t('console.confirm.publishCompCategoryBody'),
        confirm,
        cancel,
      };
    default:
      return null;
  }
}

/** Asks before a move that needs it; true when the move should go ahead. */
export async function confirmControlMove(
  t: CompsT,
  move: CompControlMove,
  category: Pick<CompLiveCategory, 'liveRung'>,
  categoryName: string,
): Promise<boolean> {
  const copy = controlConfirmCopy(t, move, category, categoryName);
  return copy ? confirmCompAction(copy) : true;
}
