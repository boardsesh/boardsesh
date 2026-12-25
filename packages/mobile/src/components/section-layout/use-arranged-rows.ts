import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import {
  isSameSectionLayout,
  stepsToListedNeighbour,
  type SectionLayoutSpec,
  type SectionMoveDirection,
} from '../../lib/section-layout';
import { useSectionLayout, type SectionLayoutStore } from '../../lib/section-layout-store';
import { trackSettingChanged } from '../../lib/settings-analytics';
import type { MoreRow } from '../MoreForm.types';
import { movableFormRows } from './section-layout-form-rows';
import { useMovableFormRows } from './use-movable-form-rows';

type ArrangedRowsOptions<Id extends string> = {
  store: SectionLayoutStore<Id>;
  spec: SectionLayoutSpec<Id>;
  /** What each of them is called. The same object while nothing changed. */
  names: Readonly<Record<Id, string>>;
  /** Leaves out what this climber can't have. Its place and its switch stay as they are. The same function each time. */
  isListed?: (id: Id) => boolean;
  /** The page and the name `Setting Changed` has for it, "videos" and "editorTab". The rows are named by it too. */
  page: string;
  name: string;
  restoreKey: string;
  testID: string;
};

const listAll = () => true;

/** The rows of a Settings section that show, hide and move the parts of a layout, and the button that puts it back. */
export function useArrangedRows<Id extends string>({
  store,
  spec,
  names,
  isListed = listAll,
  page,
  name,
  restoreKey,
  testID,
}: ArrangedRowsOptions<Id>): MoreRow[] {
  const { t } = useTranslation('common');
  const layout = useSectionLayout(store);
  const rows = useMemo(
    () =>
      layout.order.filter(isListed).map((id) => ({ id, label: names[id], visible: layout.visible[id], movable: true })),
    [layout, isListed, names],
  );
  const onVisibleChange = useCallback(
    (id: Id, visible: boolean) => {
      hapticSelection();
      trackSettingChanged(page, `${name}.${id}`, visible);
      store.setVisible(id, visible);
    },
    [store, page, name],
  );
  const onMove = useCallback(
    (id: Id, direction: SectionMoveDirection): boolean => {
      const steps = stepsToListedNeighbour(store.getLayout().order, id, direction, isListed);
      if (steps === 0) {
        return false;
      }
      trackSettingChanged(page, direction === -1 ? `${name}.moveUp` : `${name}.moveDown`, id);
      for (let step = 0; step < steps; step += 1) {
        store.move(id, direction);
      }
      return true;
    },
    [store, isListed, page, name],
  );
  const movable = useMovableFormRows({ rows, onVisibleChange, onMove, testID });
  const isDefault = isSameSectionLayout(layout, spec.defaults);
  const restoreDefaults = useCallback(() => {
    hapticSelection();
    trackSettingChanged(page, `${name}.preset`, 'default');
    store.restoreDefaults();
  }, [store, page, name]);

  return useMemo(
    () => [
      ...movableFormRows(t, movable, onVisibleChange, { key: `${name}Rows`, keyPrefix: `${name}.` }),
      {
        kind: 'button',
        key: restoreKey,
        label: t('mobile.settings.quickFilters.restoreDefaults'),
        disabled: isDefault,
        onPress: restoreDefaults,
      },
    ],
    [t, movable, onVisibleChange, name, restoreKey, isDefault, restoreDefaults],
  );
}
