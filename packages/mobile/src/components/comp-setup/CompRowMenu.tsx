import { useCallback, useMemo } from 'react';
import type { AccessibilityActionEvent, AccessibilityActionInfo } from 'react-native';
import { AppMenu } from '../AppMenu';
import { BOARD_MENU_BUTTON_SIZE } from '../board-discovery/board-menu-metrics';

export type CompRowMenuItem<Key extends string> = {
  key: Key;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
};

/**
 * A row's ⋯ menu and the same actions for screen readers, so VoiceOver and
 * TalkBack reach "Move up" or "Remove" from the row itself. The menu is the
 * reorder on these screens: drag handles would fight the list's scroll.
 */
export function useCompRowMenu<Key extends string>(
  items: readonly CompRowMenuItem<Key>[],
  onSelect: (key: Key) => void,
  accessibilityLabel: string,
) {
  const actions = useMemo(
    () =>
      items.map((item) => ({
        label: item.label,
        destructive: item.destructive,
        disabled: item.disabled,
        dividerBefore: item.dividerBefore,
      })),
    [items],
  );
  const onSelectIndex = useCallback(
    (index: number) => {
      const item = items[index];
      if (item && !item.disabled) {
        onSelect(item.key);
      }
    },
    [items, onSelect],
  );
  const accessibilityActions = useMemo<AccessibilityActionInfo[]>(
    () => items.filter((item) => !item.disabled).map((item) => ({ name: item.key, label: item.label })),
    [items],
  );
  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const item = items.find((candidate) => candidate.key === event.nativeEvent.actionName);
      if (item && !item.disabled) {
        onSelect(item.key);
      }
    },
    [items, onSelect],
  );
  const accessory = useMemo(
    () =>
      items.length > 0 ? (
        <AppMenu
          iconName="more"
          iconAppearance="plain"
          anchorSize={BOARD_MENU_BUTTON_SIZE}
          accessibilityLabel={accessibilityLabel}
          actions={actions}
          onSelectIndex={onSelectIndex}
        />
      ) : undefined,
    [items.length, accessibilityLabel, actions, onSelectIndex],
  );
  return { accessory, accessibilityActions, onAccessibilityAction };
}
