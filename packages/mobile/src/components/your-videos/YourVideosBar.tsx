import { useTranslation } from 'react-i18next';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import { SheetTopBar } from '../SheetTopBar';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';

export type SelectionInBar = {
  number: number;
  /** How many posts Post would make. It isn't there for none. */
  posts: number;
  /** Why Post doesn't count all of them. */
  note: string | undefined;
  menu: CompareMenuAction[];
};
export type YourVideosBarProps = {
  /** Null while nothing is being selected. */
  selection: SelectionInBar | null;
  /** Record, or import from Photos. */
  add: CompareMenuAction[];
  canSelect: boolean;
  isBusy: boolean;
  onClose: () => void;
  onStartSelecting: () => void;
  onStopSelecting: () => void;
  onPost: () => void;
};

const whileFree = (actions: CompareMenuAction[], isBusy: boolean) =>
  isBusy ? actions.map((action) => ({ ...action, disabled: true })) : actions;

/** Every action of the page. What it offers follows what the climber is doing: looking or selecting. */
export function YourVideosBar({
  selection,
  add,
  canSelect,
  isBusy,
  onClose,
  onStartSelecting,
  onStopSelecting,
  onPost,
}: YourVideosBarProps) {
  const { t } = useTranslation('video');
  if (selection) {
    const { number, posts, note, menu } = selection;
    return (
      <SheetTopBar
        title={number > 0 ? t('attempts.selected', { number }) : t('yours.selectVideos')}
        subtitle={note}
        wrapSubtitle
        titleAlign="start"
        leading={{ kind: 'close', onPress: onStopSelecting, disabled: isBusy }}
        trailingAccessory={
          menu.length > 0 ? (
            <AppMenu
              iconName="more"
              accessibilityLabel={t('compare.options')}
              actions={whileFree(menu, isBusy)}
              onSelectIndex={(index) => menu[index]?.onSelect()}
            />
          ) : undefined
        }
        trailing={
          posts > 0
            ? {
                kind: 'forward',
                label: t('yours.post', { number: posts }),
                prominent: true,
                disabled: isBusy,
                onPress: onPost,
                testID: 'post-selected',
              }
            : undefined
        }
      />
    );
  }
  // A menu of one is a tap too many.
  const only = add.length === 1 ? add[0] : null;
  return (
    <SheetTopBar
      title={t('yours.title')}
      titleAlign="start"
      leading={{ kind: 'close', onPress: onClose, disabled: isBusy }}
      trailingAccessory={
        only ? (
          <ChromeIconButton
            icon="plus"
            role="action"
            accessibilityLabel={only.label}
            disabled={isBusy}
            onPress={only.onSelect}
          />
        ) : (
          <AppMenu
            iconName="plus"
            accessibilityLabel={t('bulk.more')}
            actions={whileFree(add, isBusy)}
            onSelectIndex={(index) => add[index]?.onSelect()}
          />
        )
      }
      trailing={
        canSelect
          ? {
              kind: 'forward',
              label: t('yours.select'),
              onPress: onStartSelecting,
              disabled: isBusy,
              testID: 'select-videos',
            }
          : undefined
      }
    />
  );
}
